# One housemate doing an absent housemate's turns, open-ended until an admin ends it. The cover is
# written onto each eligible turn as a stamp (`shifts.stand_in_id`) by StandInStamp, so everything
# that reads `covering_member` keeps working.
class StandIn < ApplicationRecord
  belongs_to :group
  belongs_to :absent_member, class_name: "Member"
  belongs_to :stand_in_member, class_name: "Member"

  has_many :shifts, dependent: :restrict_with_error

  scope :open, -> { where(ended_on: nil) }

  validates :starts_on, presence: true
  validates :created_stand_in_member, inclusion: { in: [ true, false ] }
  validate :members_belong_to_the_group
  validate :members_differ
  validate :stand_in_member_active
  validate :no_chains, if: :open?

  # The open stand-in under which this member is absent for a turn on `due_on`, if any. Guards use
  # this per-turn test rather than "away today", so a stand-in set up ahead already protects its turns.
  def self.absent_for(member_id, due_on, among: open)
    among.find { |stand_in| stand_in.absent_member_id == member_id && due_on >= stand_in.starts_on }
  end

  def open?
    ended_on.nil?
  end

  # "Away" is the visible state: open and already started on the house's calendar.
  def started?
    starts_on <= group.today
  end

  private

  def members_belong_to_the_group
    { absent_member: absent_member, stand_in_member: stand_in_member }.each do |name, member|
      next if member.nil? || member.group_id == group_id

      errors.add(name, :not_in_group, message: "must belong to the same house")
    end
  end

  def members_differ
    return if absent_member_id.nil? || absent_member_id != stand_in_member_id

    errors.add(:stand_in_member, :same_member, message: "can't stand in for themselves")
  end

  def stand_in_member_active
    return if stand_in_member.nil? || stand_in_member.active?

    errors.add(:stand_in_member, :inactive, message: "has left the house")
  end

  def no_chains
    others = StandIn.open.where.not(id: id)
    if others.exists?(absent_member_id: absent_member_id)
      errors.add(:absent_member, :already_away, message: "already has a stand-in")
    end
    if others.exists?(stand_in_member_id: absent_member_id)
      errors.add(:absent_member, :standing_in, message: "is standing in for someone else")
    end
    if others.exists?(stand_in_member_id: stand_in_member_id)
      errors.add(:stand_in_member, :busy, message: "is already standing in for someone else")
    end
    return unless others.exists?(absent_member_id: stand_in_member_id)

    errors.add(:stand_in_member, :away, message: "is away with their own stand-in")
  end
end
