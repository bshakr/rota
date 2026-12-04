require "rails_helper"

RSpec.describe "Stand-in welcome SMS delivery" do
  let(:group) { create(:group, name: "Alma Road") }
  let(:raph) { create(:member, group: group, name: "Raph") }
  let(:sam) { create(:member, group: group, name: "Sam") }
  let!(:stand_in) do
    StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: Date.current + 1,
      created_stand_in_member: true)
  end
  let(:message) { SmsMessage.create!(member: sam, kind: :stand_in_welcome) }

  it "sends fixed copy naming the absent housemate, the house and the stand-in's own link" do
    request = stub_twilio_send

    SendSmsJob.perform_now(message.id)

    expect(request).to have_been_requested.once
    expect(message.reload).to be_sent
    expect(message.body).to start_with("Hi Sam, you're standing in for Raph at Alma Road.")
    expect(message.body).to include("/s/#{sam.access_token}")
    expect(message.body).not_to include("—")
  end

  it "is a shiftless kind, held so in the model and the database" do
    expect(build(:sms_message, kind: :stand_in_welcome, member: sam, days_before: nil)).not_to be_valid

    shift = create(:shift, rota: create(:rota, group: group), assigned_member: raph)
    expect {
      SmsMessage.new(kind: :stand_in_welcome, member: sam).tap { |row| row.shift_id = shift.id }.save!(validate: false)
    }.to raise_error(ActiveRecord::StatementInvalid, /sms_messages_shift_for_kind/)
  end

  it "is not sent once the stand-in has ended" do
    message
    stand_in.update!(ended_on: Date.current)
    expect(Sms).not_to receive(:deliver)

    SendSmsJob.perform_now(message.id)

    expect(message.reload).to have_attributes(status: "failed", error_code: SmsMessage::STAND_IN_ENDED)
  end

  it "is not sent to a stand-in who has opted out" do
    message
    sam.update!(sms_opted_out_at: Time.current)
    expect(Sms).not_to receive(:deliver)

    SendSmsJob.perform_now(message.id)

    expect(message.reload).to have_attributes(status: "failed", error_code: SmsMessage::NOT_CONTACTABLE)
  end

  it "appears in the house's SMS log with no shift" do
    expect(SmsMessageSerializer.one(message)).to include(kind: "stand_in_welcome", shift: nil)
  end
end

RSpec.describe "Stand-in welcome SMS across arrangements" do
  let(:group) { create(:group, name: "Alma Road") }
  let(:raph) { create(:member, group: group, name: "Raph") }
  let(:ciara) { create(:member, group: group, name: "Ciara") }
  let(:sam) { create(:member, group: group, name: "Sam") }

  def start(absent) = StandInStart.new(absent_member: absent, stand_in_member: sam, starts_on: group.today + 1).call.stand_in
  def welcomes = SmsMessage.stand_in_welcome.where(member: sam).order(:id)

  it "never sends an ended arrangement's delayed welcome, so the next one goes out once" do
    request = stub_twilio_send
    StandInEnd.new(start(raph), stand_in_member_leaves: false).call
    expect(welcomes.first).to have_attributes(status: "failed", error_code: SmsMessage::STAND_IN_ENDED)
    start(ciara)
    old_welcome, new_welcome = welcomes.to_a

    [ old_welcome, new_welcome ].each { |message| SendSmsJob.perform_now(message.id) }

    expect(old_welcome.reload).to have_attributes(status: "failed", error_code: SmsMessage::STAND_IN_ENDED)
    expect(new_welcome.reload).to be_sent
    expect(new_welcome.body).to start_with("Hi Sam, you're standing in for Ciara")
    expect(request).to have_been_requested.once
  end

  it "skips a welcome from before the open arrangement began, even one that was mid-send when it ended" do
    first = start(raph)
    old_welcome = welcomes.first
    old_welcome.update_columns(status: "sending") # claimed by a run that will release it on a transient failure
    StandInEnd.new(first, stand_in_member_leaves: false).call
    start(ciara)
    old_welcome.update_columns(status: "pending")
    expect(Sms).not_to receive(:deliver)

    SendSmsJob.perform_now(old_welcome.id)

    expect(old_welcome.reload).to have_attributes(status: "failed", error_code: SmsMessage::STAND_IN_ENDED)
  end
end
