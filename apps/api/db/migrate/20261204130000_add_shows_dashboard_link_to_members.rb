# A display hint for the member page only, set by hand. It grants nothing: see MemberSchedulesController.
class AddShowsDashboardLinkToMembers < ActiveRecord::Migration[8.1]
  def change
    add_column :members, :shows_dashboard_link, :boolean, default: false, null: false
  end
end
