class CreateStandIns < ActiveRecord::Migration[8.1]
  def up
    create_table :stand_ins do |t|
      t.references :group, null: false, foreign_key: true
      t.references :absent_member, null: false, foreign_key: { to_table: :members }, index: false
      t.references :stand_in_member, null: false, foreign_key: { to_table: :members }, index: false
      t.date :starts_on, null: false
      t.date :ended_on
      t.boolean :created_stand_in_member, null: false
      t.timestamps
    end

    add_check_constraint :stand_ins, "stand_in_member_id <> absent_member_id", name: "stand_ins_members_differ"
    add_index :stand_ins, :absent_member_id
    add_index :stand_ins, :stand_in_member_id
    add_index :stand_ins, :absent_member_id, unique: true, where: "ended_on IS NULL",
      name: "index_stand_ins_one_open_per_absent_member"
    add_index :stand_ins, :stand_in_member_id, unique: true, where: "ended_on IS NULL",
      name: "index_stand_ins_one_open_per_stand_in_member"

    add_reference :shifts, :stand_in, foreign_key: true
    add_check_constraint :shifts, "stand_in_id IS NULL OR covering_member_id IS NOT NULL",
      name: "shifts_stand_in_has_cover"

    remove_check_constraint :sms_messages, name: "sms_messages_kind_known"
    add_check_constraint :sms_messages,
      "kind IN ('reminder', 'cover_notice', 'member_login', 'stand_in_welcome')", name: "sms_messages_kind_known"
    remove_check_constraint :sms_messages, name: "sms_messages_shift_for_kind"
    add_check_constraint :sms_messages,
      "(kind IN ('member_login', 'stand_in_welcome') AND shift_id IS NULL AND days_before IS NULL) " \
      "OR (kind NOT IN ('member_login', 'stand_in_welcome') AND shift_id IS NOT NULL)",
      name: "sms_messages_shift_for_kind"
  end

  def down
    raise ActiveRecord::IrreversibleMigration, "Contains stand-in history and welcome texts; roll forward instead"
  end
end
