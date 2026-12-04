require "rails_helper"

# The lock rule for StandInStart and StandInEnd: every rota of the house, ascending by id, before any
# shift is written or any stand-in is read for stamping.
RSpec.describe "StandInStart and StandInEnd locking" do
  let(:group) { create(:group) }
  let(:today) { group.today }
  let!(:rotas) do
    Array.new(3) do
      create(:rota, :with_roster, roster_size: 2, group: group, starts_on: today, interval_count: 1,
        interval_unit: "day").tap { |rota| ShiftGenerator.new(rota).call }
    end
  end
  let(:raph) { rotas.last.rota_positions.first.member }
  let(:sam) { create(:member, group: group) }

  # SQL text, plus the id of each rota row locked, in order.
  def statements_during
    statements = []
    @locked_rota_ids = []
    subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
      statements << payload[:sql]
      if payload[:sql].match?(/FROM "rotas".*FOR UPDATE/i)
        @locked_rota_ids << Array(payload[:type_casted_binds]).first
      end
    end
    yield
    statements
  ensure
    ActiveSupport::Notifications.unsubscribe(subscriber)
  end

  def rota_locks(_statements) = @locked_rota_ids

  def expect_locks_first(statements)
    first_lock = statements.index { |sql| sql.match?(/FROM "rotas".*FOR UPDATE/i) }
    first_write = statements.index { |sql| sql.match?(/UPDATE "shifts"|UPDATE shifts|INSERT INTO "stand_ins"/i) }
    expect(first_lock).to be < first_write
    expect(rota_locks(statements).uniq.first(3)).to eq(rotas.map(&:id).sort)
  end

  it "start locks every rota of the house in ascending id order before writing" do
    statements = statements_during do
      StandInStart.new(absent_member: raph, stand_in_member: sam, starts_on: today + 1).call
    end

    expect_locks_first(statements)
  end

  it "end locks every rota of the house in ascending id order before setting ended_on" do
    stand_in = StandInStart.new(absent_member: raph, stand_in_member: sam, starts_on: today + 1).call.stand_in

    statements = statements_during { StandInEnd.new(stand_in, stand_in_member_leaves: false).call }

    first_lock = statements.index { |sql| sql.match?(/FROM "rotas".*FOR UPDATE/i) }
    ended = statements.index { |sql| sql.match?(/UPDATE "stand_ins"/i) }
    expect(first_lock).to be < ended
    expect(rota_locks(statements).uniq.first(3)).to eq(rotas.map(&:id).sort)
  end
end
