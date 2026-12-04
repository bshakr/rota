require "rails_helper"

# Stamping: Raph's eligible turns carry Sam as their cover, marked with the stand-in. Applied by
# ShiftGenerator under the rota lock, so the daily top-up, a rota save and regeneration all stamp.
RSpec.describe "Stand-in stamping" do
  include ActiveJob::TestHelper

  let(:now) { Time.utc(2026, 7, 13, 9, 0) }
  let(:today) { Date.new(2026, 7, 13) }
  let(:group) { create(:group, timezone: "Europe/London") }

  around { |example| travel_to(now) { example.run } }

  # Daily, three people, anchored in the past: Raph has a turn every third day, including today.
  let(:rota) do
    create(:rota, :with_roster, roster_size: 3, group: group, starts_on: today - 3,
      interval_count: 1, interval_unit: "day").tap { |r| ShiftGenerator.new(r).call }
  end
  let(:raph) { rota.shifts.find_by!(due_on: today).assigned_member }
  let(:sam) { create(:member, group: group, name: "Sam") }

  def open_stand_in(starts_on: today + 1)
    StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: starts_on,
      created_stand_in_member: true)
  end

  def raphs_turns = rota.shifts.where(assigned_member: raph).order(:due_on)

  describe StandInStamp do
    it "stamps Raph's uncovered turns from the start date, strictly after today, and nothing else" do
      stand_in = open_stand_in(starts_on: today + 6)

      rota.with_lock { StandInStamp.apply(rota) }

      stamped, unstamped = raphs_turns.partition { |shift| shift.due_on >= today + 6 }
      expect(stamped).to all(have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id))
      expect(unstamped).to all(have_attributes(covering_member_id: nil, stand_in_id: nil))
      expect(rota.shifts.where.not(assigned_member: raph).where.not(covering_member_id: nil)).to be_empty
    end

    it "never stamps today's turn, even when the stand-in starts today" do
      open_stand_in(starts_on: today)

      rota.with_lock { StandInStamp.apply(rota) }

      expect(rota.shifts.find_by!(due_on: today)).to have_attributes(covering_member_id: nil, stand_in_id: nil)
      expect(rota.shifts.find_by!(due_on: today + 3).stand_in_id).to be_present
    end

    it "leaves a turn somebody already covers exactly as it is" do
      ciara = create(:member, group: group)
      covered = raphs_turns.future(today).first
      covered.update!(covering_member: ciara)
      open_stand_in

      rota.with_lock { StandInStamp.apply(rota) }

      expect(covered.reload).to have_attributes(covering_member_id: ciara.id, stand_in_id: nil)
    end

    it "ignores an ended stand-in" do
      open_stand_in.update!(ended_on: today)

      rota.with_lock { StandInStamp.apply(rota) }

      expect(rota.shifts.where.not(stand_in_id: nil)).to be_empty
    end
  end

  describe "through ShiftGenerator" do
    it "stamps the turns it inserts, and sends no text for any of them" do
      stand_in = open_stand_in
      rota.shifts.future(today + 30).delete_all

      expect {
        ShiftGenerator.new(rota).call
      }.not_to have_enqueued_job(SendSmsJob)

      expect(raphs_turns.future(today + 30)).to be_present
      expect(raphs_turns.future(today)).to all(have_attributes(stand_in_id: stand_in.id))
      expect(SmsMessage.where(member: [ raph, sam ])).to be_empty
    end

    it "stamps existing turns even when there is nothing to insert, so the top-up heals a missed stamp" do
      stand_in = open_stand_in

      expect(ShiftGenerator.new(rota).call).to eq(0)

      expect(raphs_turns.future(today)).to all(have_attributes(stand_in_id: stand_in.id))
    end

    it "takes the rota row lock before it writes any shift" do
      open_stand_in
      rota.shifts.future(today + 30).delete_all

      statements = []
      subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
        statements << payload[:sql]
      end
      ShiftGenerator.new(Rota.find(rota.id)).call
      ActiveSupport::Notifications.unsubscribe(subscriber)

      rota_lock = statements.index { |sql| sql.match?(/FROM "rotas".*FOR UPDATE/i) }
      first_write = statements.index { |sql| sql.match?(/INSERT INTO "shifts"|UPDATE "shifts"/i) }
      stand_in_read = statements.index { |sql| sql.match?(/\bstand_ins\b/) }
      expect(rota_lock).not_to be_nil
      expect(rota_lock).to be < first_write
      expect(rota_lock).to be < stand_in_read
    end

    it "is what the daily top-up runs" do
      stand_in = open_stand_in

      TopUpShiftWindowsJob.perform_now

      expect(raphs_turns.future(today)).to all(have_attributes(stand_in_id: stand_in.id))
    end
  end

  describe "regeneration" do
    let(:ciara) { create(:member, group: group, name: "Ciara") }

    it "on a roster change, rebuilds stamped turns where Raph's turns now fall and keeps one-off covers" do
      stand_in = open_stand_in
      ShiftGenerator.new(rota).call
      old_stamped_dates = raphs_turns.future(today).pluck(:due_on)
      one_off = rota.shifts.future(today).where.not(assigned_member: raph).first
      one_off.update!(covering_member: ciara)

      # Raph moves from the front of the order to the back.
      slot = rota.rota_positions.find_by!(member: raph)
      slot.update!(position: 99)
      RotaRegenerator.new(rota.reload).roster_changed

      expect(one_off.reload.covering_member).to eq(ciara)
      new_raph = raphs_turns.future(today)
      # His slot moved, so none of his old dates is his any more.
      expect(new_raph.pluck(:due_on) & old_stamped_dates).to be_empty
      expect(new_raph).to all(have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id))
      expect(rota.shifts.future(today).where.not(stand_in_id: nil).where.not(assigned_member: raph)).to be_empty
    end

    it "on a schedule change, does not list stamps as dropped covers, and reapplies them" do
      stand_in = open_stand_in
      ShiftGenerator.new(rota).call
      one_off = rota.shifts.future(today).where.not(assigned_member: raph).first
      one_off.update!(covering_member: ciara)
      regenerator = RotaRegenerator.new(rota)

      warning = regenerator.schedule_change_warning
      rota.update!(interval_count: 2)
      outcome = RotaRegenerator.new(rota).schedule_changed

      expect(warning[:dropped_covers].map { |cover| cover[:shift_id] }).to eq([ one_off.id ])
      expect(outcome.dropped_covers.map { |cover| cover[:shift_id] }).to eq([ one_off.id ])
      expect(raphs_turns.future(today)).to be_present
      expect(raphs_turns.future(today)).to all(have_attributes(stand_in_id: stand_in.id))
    end
  end
end
