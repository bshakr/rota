# Starts a stand-in: in one transaction, under every rota lock of the house, creates the stand-in
# housemate if new, records the stand-in, reverts covers the absent member had agreed to take inside
# it, and stamps their turns. Records one welcome text, enqueued after commit.
class StandInStart
  Result = Data.define(:stand_in, :reverted_covers, :error) do
    def ok? = error.nil?
  end

  # (attribute, validation type) on StandIn to the error token the API answers with.
  ERRORS = {
    %i[absent_member already_away] => :already_away,
    %i[absent_member standing_in] => :absent_member_standing_in,
    %i[stand_in_member busy] => :stand_in_member_busy,
    %i[stand_in_member away] => :stand_in_member_away,
    %i[stand_in_member inactive] => :stand_in_member_inactive,
    %i[stand_in_member same_member] => :same_member
  }.freeze

  class Refused < StandardError
    attr_reader :token

    def initialize(token)
      @token = token
      super(token.to_s)
    end
  end

  # Pass `stand_in_member` for an existing housemate, or `new_member` attributes to create one.
  def initialize(absent_member:, starts_on:, stand_in_member: nil, new_member: nil)
    @absent_member = absent_member
    @group = absent_member.group
    @starts_on = starts_on
    @stand_in_member = stand_in_member
    @new_member = new_member
  end

  def call
    welcome_id = nil
    stand_in = nil
    reverted = nil

    Member.transaction do
      StandIn.lock_rotas!(group)
      today = group.today
      raise Refused, :starts_in_the_past if starts_on < today
      raise Refused, :absent_member_inactive unless absent_member.reload.active?

      member = stand_in_member&.reload || group.members.create!(new_member)
      stand_in = create_stand_in(member)
      reverted = revert_covers(today)
      group.rotas.each { |rota| StandInStamp.apply(rota) }
      welcome_id = SmsMessage.create!(kind: :stand_in_welcome, member: member, status: :pending).id if member.contactable?
    end

    SendSmsJob.perform_later(welcome_id) if welcome_id
    Result.new(stand_in: stand_in, reverted_covers: reverted, error: nil)
  rescue Refused => e
    Result.new(stand_in: nil, reverted_covers: [], error: e.token)
  rescue ActiveRecord::RecordNotUnique
    # Lost a race with another start for the same people; the partial unique indexes decided it.
    Result.new(stand_in: nil, reverted_covers: [], error: :stand_in_conflict)
  end

  private

  attr_reader :absent_member, :group, :starts_on, :stand_in_member, :new_member

  def create_stand_in(member)
    StandIn.create!(group: group, absent_member: absent_member, stand_in_member: member, starts_on: starts_on,
      created_stand_in_member: stand_in_member.nil?)
  rescue ActiveRecord::RecordInvalid => e
    detail = e.record.errors.details.flat_map { |attribute, list| list.map { |item| [ attribute, item[:error] ] } }.first
    raise Refused, ERRORS.fetch(detail, :validation_failed)
  end

  # Covers the absent member agreed to take for others, from the start date and strictly after today.
  # Named against whoever now holds the turn, which is the assignee unless they are away themselves.
  def revert_covers(today)
    covers = Shift.where(rota_id: group.rotas.select(:id)).future(today)
      .where(covering_member_id: absent_member.id).where(due_on: starts_on..)
      .includes(:rota, :assigned_member).order(:due_on, :id).to_a
    Shift.where(id: covers.map(&:id)).update_all(covering_member_id: nil, updated_at: Time.current) if covers.any?

    covers.map { |shift| StandIn.reverted_cover_summary(shift) }
  end
end
