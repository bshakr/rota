# Ends a stand-in: in one transaction, under every rota lock of the house, sets `ended_on` to the
# group's today and clears its stamps on turns strictly after today. Today's and past turns keep the
# stand-in. Optionally removes the stand-in housemate through MemberRemoval. Sends no texts.
class StandInEnd
  Result = Data.define(:stand_in, :stand_in_member_left, :reassigned, :dropped_covers)

  # `stand_in_member_leaves` nil means the default: leave when the start created them.
  def initialize(stand_in, stand_in_member_leaves: nil)
    @stand_in = stand_in
    @leaves = stand_in_member_leaves.nil? ? stand_in.created_stand_in_member : stand_in_member_leaves
  end

  def call
    Member.transaction do
      StandIn.lock_rotas!(stand_in.group)
      stand_in.lock!
      raise ActiveRecord::RecordNotFound, "stand-in #{stand_in.id} has already ended" unless stand_in.open?

      today = stand_in.group.today
      stand_in.update!(ended_on: today)
      Shift.where(stand_in_id: stand_in.id).future(today)
        .update_all(covering_member_id: nil, stand_in_id: nil, updated_at: Time.current)
      # Only `pending` rows: a row SendSmsJob has already claimed is the job's, and it re-checks.
      SmsMessage.stand_in_welcome.where(member_id: stand_in.stand_in_member_id, status: :pending)
        .update_all(status: "failed", error_code: SmsMessage::STAND_IN_ENDED, updated_at: Time.current)

      removal = MemberRemoval.new(stand_in.stand_in_member).call if leaves
      Result.new(stand_in: stand_in, stand_in_member_left: leaves,
        reassigned: removal&.reassigned || [], dropped_covers: removal&.dropped_covers || [])
    end
  end

  private

  attr_reader :stand_in, :leaves
end
