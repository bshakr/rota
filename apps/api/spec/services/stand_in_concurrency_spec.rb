require "rails_helper"

# Real threads on separate connections, so the house lock is contended for real. One start is held
# open after inserting its stand-in, uncommitted, while a second operation on the same house runs.
RSpec.describe "Stand-ins under real concurrency", :no_fixture_transaction do
  self.use_transactional_tests = false

  after do
    next unless @group

    rota_ids = Rota.where(group_id: @group.id).pluck(:id)
    member_ids = Member.where(group_id: @group.id).pluck(:id)
    SmsMessage.where(member_id: member_ids).delete_all
    Shift.where(rota_id: rota_ids).delete_all
    StandIn.where(group_id: @group.id).delete_all
    RotaPosition.where(rota_id: rota_ids).delete_all
    Rota.where(id: rota_ids).delete_all
    Member.where(group_id: @group.id).delete_all
    Group.where(id: @group.id).delete_all
  end

  # Runs `StandInStart` for Sam-for-Raph in a thread that pauses after inserting its stand-in, runs
  # `other` in a second thread, then lets the start commit. Returns [start result, other result].
  def race_start_against(absent:, stand_in:, &other)
    inserted = Queue.new
    may_commit = Queue.new
    allow_any_instance_of(StandInStart).to receive(:create_stand_in).and_wrap_original do |original, *args|
      original.call(*args).tap do
        next unless Thread.current[:hold_start]

        inserted << true
        may_commit.pop
      end
    end

    start = Thread.new do
      Thread.current[:hold_start] = true
      ActiveRecord::Base.connection_pool.with_connection do
        StandInStart.new(absent_member: Member.find(absent.id), stand_in_member: Member.find(stand_in.id),
          starts_on: @group.today + 1).call
      end
    end
    inserted.pop

    second = Thread.new { ActiveRecord::Base.connection_pool.with_connection(&other) }
    sleep 0.3 # let the second operation reach the house lock, so it is decided under contention
    may_commit << true

    [ start.value, second.value ]
  end

  it "lets only one of two chained starts in a house with no rotas commit" do
    @group = create(:group)
    raph, sam, ciara = %w[Raph Sam Ciara].map { |name| create(:member, group: @group, name: name) }

    first, second = race_start_against(absent: raph, stand_in: sam) do
      StandInStart.new(absent_member: Member.find(sam.id), stand_in_member: Member.find(ciara.id),
        starts_on: @group.today + 1).call
    end

    expect([ first, second ].count(&:ok?)).to eq(1)
    expect(second.error).to eq(:absent_member_standing_in)
    expect(StandIn.open.where(group_id: @group.id).count).to eq(1)
  end

  it "removing the stand-in housemate while a start commits ends that stand-in rather than missing it" do
    @group = create(:group)
    raph, sam = %w[Raph Sam].map { |name| create(:member, group: @group, name: name) }
    rota = create(:rota, group: @group, starts_on: @group.today + 200)
    turn = create(:shift, rota: rota, assigned_member: raph, due_on: @group.today + 3)

    started, removal = race_start_against(absent: raph, stand_in: sam) do
      MemberRemoval.new(Member.find(sam.id)).call
    end

    expect(started).to be_ok
    expect(removal.ended_stand_in&.id).to eq(started.stand_in.id)
    expect(sam.reload).not_to be_active
    expect(StandIn.open.where(group_id: @group.id)).to be_empty
    expect(turn.reload).to have_attributes(covering_member_id: nil, stand_in_id: nil)
  end
end
