# A person who takes turns. `access_token` is deliberately exposed: it is the member's magic link,
# and handing it out — copying the link, texting it — is a core admin action, so the admin API is
# where it belongs. `contactable` folds "active and not opted out" into the one boolean the UI acts
# on, rather than making the client re-derive the rule the reminder sweep already owns.
class MemberSerializer < ApplicationSerializer
  # Preload these on a list to keep `stand_in` from costing queries per member.
  PRELOADS = [
    :group,
    { open_absence: %i[group absent_member stand_in_member], open_stand_in: %i[group absent_member stand_in_member] }
  ].freeze

  def as_json
    {
      id: record.id,
      name: record.name,
      phone_e164: record.phone_e164,
      active: record.active,
      contactable: record.contactable?,
      sms_opted_out_at: record.sms_opted_out_at,
      access_token: record.access_token,
      stand_in: stand_in
    }
  end

  private

  # The member's open stand-in in either role: `absent` (they are away, or will be) or `stand_in`.
  def stand_in
    if record.open_absence
      StandInSerializer.one(record.open_absence).merge(role: "absent")
    elsif record.open_stand_in
      StandInSerializer.one(record.open_stand_in).merge(role: "stand_in")
    end
  end
end
