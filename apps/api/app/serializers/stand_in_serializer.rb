# One stand-in. `started` is whether its start date has arrived on the house's calendar, which is
# what turns "Sam stands in from 8 Dec" into "Raph is away".
class StandInSerializer < ApplicationSerializer
  def as_json
    {
      id: record.id,
      starts_on: record.starts_on,
      ended_on: record.ended_on,
      started: record.started?,
      created_stand_in_member: record.created_stand_in_member,
      absent_member: member(record.absent_member),
      stand_in_member: member(record.stand_in_member)
    }
  end

  private

  def member(member)
    { id: member.id, name: member.name }
  end
end
