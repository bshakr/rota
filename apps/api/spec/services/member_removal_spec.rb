require "rails_helper"

RSpec.describe MemberRemoval do
  let(:group) { create(:group) }

  def rostered_rota(size:)
    rota = create(:rota, :with_roster, group: group, roster_size: size,
      starts_on: group.today, interval_unit: "day", interval_count: 1)
    ShiftGenerator.new(rota).call
    rota
  end

  it "deactivates the member without destroying them" do
    member = create(:member, group: group)

    result = described_class.new(member).call

    expect(member.reload.active).to be(false)
    expect(result.reassigned).to eq([])
    expect(result.dropped_covers).to eq([])
  end

  it "removes the member from every rota's roster" do
    rota = rostered_rota(size: 3)
    member = rota.rota_positions.order(:position).first.member

    described_class.new(member).call

    expect(rota.reload.rota_positions.map(&:member_id)).not_to include(member.id)
  end

  it "reassigns the departing member's future turns to whoever now holds them" do
    rota = rostered_rota(size: 3)
    member = rota.rota_positions.order(:position).first.member

    reassigned = described_class.new(member).call.reassigned

    expect(reassigned).to be_present
    reassigned.each do |entry|
      shift = rota.reload.shifts.find_by(due_on: entry[:due_on])
      expect(entry[:now_assigned_member_id]).to eq(shift.responsible_member.id)
      expect(entry[:now_assigned_member_id]).not_to eq(member.id)
    end
  end

  # When the leaver was the rota's only person, there is no one left to take the turn: the rota falls
  # to draft, its future shifts vanish, and the enumeration says so honestly rather than inventing an
  # assignee.
  it "reports no new assignee when removing the rota's last member drops it to draft" do
    rota = rostered_rota(size: 1)
    member = rota.rota_positions.sole.member

    reassigned = described_class.new(member).call.reassigned

    expect(rota.reload).to be_draft
    expect(reassigned).to be_present
    expect(reassigned.map { |entry| entry[:now_assigned_member_id] }).to all(be_nil)
  end

  it "leaves past shifts untouched — history is not rewritten" do
    rota = create(:rota, :with_roster, group: group, roster_size: 2,
      starts_on: 30.days.ago.to_date, interval_unit: "day", interval_count: 1)
    ShiftGenerator.new(rota).call
    member = rota.rota_positions.order(:position).first.member
    past = rota.shifts.where(assigned_member_id: member.id).where(shifts: { due_on: ..group.today }).to_a
    expect(past).to be_present

    described_class.new(member).call

    past.each { |shift| expect(shift.reload.assigned_member_id).to eq(member.id) }
  end

  # This service writes covers across several rotas (a bulk cover-clear plus per-rota regeneration).
  # Every cover writer takes the shift's rota lock BEFORE the shift, in rota -> shift / ascending-id
  # order (see ShiftCover). If this one grabbed shift locks first (as it used to, via update_all before
  # RotaRegenerator's rota.with_lock) it would form an AB-BA cycle with a concurrent cover, and two
  # concurrent removals with overlapping rota sets would deadlock each other.
  describe "lock ordering (rota -> shift, so it cannot deadlock a cover)" do
    it "takes a rota FOR UPDATE lock before it writes any shift" do
      on_rota = rostered_rota(size: 3)
      member = on_rota.rota_positions.order(:position).first.member
      covered_rota = rostered_rota(size: 2)
      covered_rota.shifts.future(group.today).first.update!(covering_member: member)

      statements = []
      subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
        statements << payload[:sql]
      end
      described_class.new(member).call
      ActiveSupport::Notifications.unsubscribe(subscriber)

      first_rota_lock = statements.index { |sql| sql.match?(/FROM "rotas".*FOR UPDATE/i) }
      first_shift_write = statements.index { |sql| sql.match?(/UPDATE "shifts"|DELETE FROM "shifts"/i) }

      expect(first_rota_lock).not_to be_nil
      expect(first_shift_write).not_to be_nil
      expect(first_rota_lock).to be < first_shift_write
    end

    it "locks every affected rota — the member's own and any it covers into — in ascending id order" do
      on_rota = rostered_rota(size: 3)
      member = on_rota.rota_positions.order(:position).first.member
      covered_rota = rostered_rota(size: 2)
      covered_rota.shifts.future(group.today).first.update!(covering_member: member)

      ids = described_class.new(member).send(:affected_rota_ids)

      expect(ids).to eq(ids.uniq.sort)
      expect(ids).to include(on_rota.id, covered_rota.id)
    end

    it "reads the open stand-in only once the house's locks are held" do
      rostered_rota(size: 2)
      raph = create(:member, group: group, name: "Raph")
      sam = create(:member, group: group, name: "Sam")
      StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: group.today + 1,
        created_stand_in_member: false)

      statements = []
      subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
        statements << payload[:sql]
      end
      described_class.new(sam).call
      ActiveSupport::Notifications.unsubscribe(subscriber)

      first_lock = statements.index { |sql| sql.match?(/pg_advisory_xact_lock|FROM "rotas".*FOR UPDATE/i) }
      first_read = statements.index { |sql| sql.match?(/FROM "stand_ins"/i) }
      expect(first_lock).not_to be_nil
      expect(first_lock).to be < first_read
    end
  end

  describe "during a stand-in" do
    let(:rota) { create(:rota, group: group, name: "Bins", starts_on: group.today + 200) }
    let(:raph) { create(:member, group: group, name: "Raph") }
    let(:sam) { create(:member, group: group, name: "Sam") }
    let(:ciara) { create(:member, group: group, name: "Ciara") }
    let!(:stand_in) do
      StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: group.today + 1,
        created_stand_in_member: false)
    end

    it "clears a stamp along with the cover, so dropping a stand-in's covers never leaves a stamp behind" do
      turn = create(:shift, rota: rota, assigned_member: raph, due_on: group.today + 3)
      StandInStamp.apply(rota)

      described_class.new(sam).send(:drop_future_covers)

      expect(turn.reload).to have_attributes(covering_member_id: nil, stand_in_id: nil)
    end

    # Ciara is on no roster, so nothing but the re-stamp can put Sam back on the turn.
    it "re-stamps to the stand-in a one-off cover the removed housemate held on the away member's turn" do
      turn = create(:shift, rota: rota, assigned_member: raph, covering_member: ciara, due_on: group.today + 3)

      result = described_class.new(ciara).call

      expect(turn.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
      expect(result.dropped_covers).to contain_exactly(
        a_hash_including(shift_id: turn.id, reverts_to_member_id: sam.id, reverts_to_member_name: "Sam")
      )
    end
  end
end
