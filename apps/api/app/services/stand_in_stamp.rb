# Writes each open stand-in onto the absent member's eligible turns in one rota: uncovered, on or
# after the stand-in's start, and strictly after the group's today. One idempotent UPDATE.
#
# The caller must hold the rota row lock, and this reads the open stand-ins only after it is taken:
# StandInEnd takes the same lock before it sets `ended_on`, so a top-up racing an end cannot leave a
# stale stamp behind. Sends no texts.
class StandInStamp
  SQL = <<~SQL.squish.freeze
    UPDATE shifts
    SET covering_member_id = stand_ins.stand_in_member_id, stand_in_id = stand_ins.id, updated_at = :now
    FROM stand_ins
    WHERE shifts.rota_id = :rota_id
      AND stand_ins.group_id = :group_id
      AND stand_ins.ended_on IS NULL
      AND shifts.assigned_member_id = stand_ins.absent_member_id
      AND shifts.covering_member_id IS NULL
      AND shifts.due_on >= stand_ins.starts_on
      AND shifts.due_on > :today
  SQL

  # Returns the number of turns stamped.
  def self.apply(rota)
    Shift.connection.exec_update(
      Shift.sanitize_sql([ SQL, { now: Time.current, rota_id: rota.id, group_id: rota.group_id, today: rota.group.today } ]),
      "StandInStamp"
    )
  end
end
