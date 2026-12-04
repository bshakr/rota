require "rails_helper"

RSpec.describe StandIn do
  let(:group) { create(:group) }
  let(:raph) { create(:member, group: group, name: "Raph") }
  let(:sam) { create(:member, group: group, name: "Sam") }
  let(:ciara) { create(:member, group: group, name: "Ciara") }

  def stand_in(absent:, stand_in:, **attributes)
    described_class.new(group: group, absent_member: absent, stand_in_member: stand_in,
      starts_on: Date.current + 1, created_stand_in_member: false, **attributes)
  end

  def error_types(record)
    record.valid?
    record.errors.details.values.flatten.map { |detail| detail[:error] }
  end

  it "is valid for two active housemates" do
    expect(stand_in(absent: raph, stand_in: sam)).to be_valid
  end

  it "rejects a member from another house" do
    stranger = create(:member)

    record = stand_in(absent: raph, stand_in: stranger)

    expect(record).not_to be_valid
    expect(record.errors.details[:stand_in_member]).to include(error: :not_in_group)
  end

  it "rejects someone standing in for themselves, in the model and in the database" do
    expect(error_types(stand_in(absent: raph, stand_in: raph))).to include(:same_member)

    expect {
      stand_in(absent: raph, stand_in: raph).save!(validate: false)
    }.to raise_error(ActiveRecord::StatementInvalid, /stand_ins_members_differ/)
  end

  it "rejects a stand-in who has left the house" do
    sam.update!(active: false)

    expect(error_types(stand_in(absent: raph, stand_in: sam))).to include(:inactive)
  end

  describe "one open stand-in per person, and no chains" do
    before { stand_in(absent: raph, stand_in: sam).save! }

    it "rejects a second open stand-in for the same absent member" do
      expect(error_types(stand_in(absent: raph, stand_in: ciara))).to include(:already_away)
    end

    it "rejects a stand-in who is already standing in for someone" do
      expect(error_types(stand_in(absent: ciara, stand_in: sam))).to include(:busy)
    end

    it "rejects a stand-in for the stand-in" do
      expect(error_types(stand_in(absent: sam, stand_in: ciara))).to include(:standing_in)
    end

    it "rejects an away member as someone else's stand-in" do
      expect(error_types(stand_in(absent: ciara, stand_in: raph))).to include(:away)
    end

    it "is backed by partial unique indexes" do
      expect {
        stand_in(absent: raph, stand_in: ciara).save!(validate: false)
      }.to raise_error(ActiveRecord::RecordNotUnique)
    end

    it "allows a new one once the old one has ended" do
      described_class.open.find_by!(absent_member: raph).update!(ended_on: Date.current)

      expect(stand_in(absent: raph, stand_in: ciara)).to be_valid
    end
  end

  describe ".absent_for" do
    it "matches turns on or after the start date only, while open" do
      record = stand_in(absent: raph, stand_in: sam, starts_on: Date.current + 3)
      record.save!

      expect(described_class.absent_for(raph.id, Date.current + 2)).to be_nil
      expect(described_class.absent_for(raph.id, Date.current + 3)).to eq(record)
      expect(described_class.absent_for(sam.id, Date.current + 3)).to be_nil

      record.update!(ended_on: Date.current)
      expect(described_class.absent_for(raph.id, Date.current + 3)).to be_nil
    end
  end

  it "requires a cover on any stamped shift, in the database" do
    record = stand_in(absent: raph, stand_in: sam)
    record.save!
    shift = create(:shift, rota: create(:rota, group: group), assigned_member: raph)

    expect {
      shift.update_columns(stand_in_id: record.id)
    }.to raise_error(ActiveRecord::StatementInvalid, /shifts_stand_in_has_cover/)
  end
end
