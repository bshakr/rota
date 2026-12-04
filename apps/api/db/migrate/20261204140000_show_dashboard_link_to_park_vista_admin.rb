# One-off data change: the first housemate who was also made an admin. Production has no
# console access for whoever ships this, so the deploy's own migrate step does it. A no-op
# anywhere the house does not exist, and unless exactly one active housemate matches.
class ShowDashboardLinkToParkVistaAdmin < ActiveRecord::Migration[8.1]
  ORGANIZATION = "org_01M2FMQ4PH1CNCFQ1H3M7Q6YVG".freeze

  def up
    ids = matching_ids
    if ids.one?
      execute("UPDATE members SET shows_dashboard_link = TRUE WHERE id = #{ids.first.to_i}")
      say "dashboard link switched on for 1 housemate"
    else
      say "dashboard link unchanged: #{ids.size} housemates matched, expected 1"
    end
  end

  def down
    ids = matching_ids
    execute("UPDATE members SET shows_dashboard_link = FALSE WHERE id = #{ids.first.to_i}") if ids.one?
  end

  private

  def matching_ids
    select_values(<<~SQL.squish)
      SELECT members.id FROM members
      JOIN groups ON groups.id = members.group_id
      WHERE groups.workos_organization_id = #{connection.quote(ORGANIZATION)}
        AND members.active
        AND (members.name ILIKE 'Eliza' OR members.name ILIKE 'Eliza %')
    SQL
  end
end
