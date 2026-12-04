require "rails_helper"

RSpec.describe "Api::StandIns" do
  include ActiveJob::TestHelper

  let(:now) { Time.utc(2026, 7, 13, 9, 0) }
  let(:today) { Date.new(2026, 7, 13) }
  let(:group) { create(:group, workos_organization_id: "org_01FLAT", timezone: "Europe/London", name: "Alma Road") }
  def headers = workos_headers(org_id: group.workos_organization_id)

  around { |example| travel_to(now) { example.run } }

  # Daily, three people: Raph has turns today, today+3, today+6 and so on.
  let(:rota) do
    create(:rota, :with_roster, roster_size: 3, group: group, starts_on: today - 3,
      interval_count: 1, interval_unit: "day").tap { |r| ShiftGenerator.new(r).call }
  end
  let(:raph) { rota.shifts.find_by!(due_on: today).assigned_member }
  let(:ciara) { rota.shifts.find_by!(due_on: today + 1).assigned_member }
  let(:sam) { create(:member, group: group, name: "Sam") }

  def raphs_turns = rota.shifts.where(assigned_member: raph).order(:due_on)

  def start_stand_in(member = raph, **params)
    post "/api/members/#{member.id}/stand_in", params: params, headers: headers, as: :json
  end

  def end_stand_in(member = raph, **params)
    delete "/api/members/#{member.id}/stand_in", params: params, headers: headers, as: :json
  end

  describe "POST /api/members/:id/stand_in" do
    it "starts a stand-in with an existing housemate, from tomorrow by default, stamping every rota" do
      other_rota = create(:rota, group: group, starts_on: today, interval_count: 1, interval_unit: "week")
      create(:rota_position, rota: other_rota, member: raph, position: 0)
      ShiftGenerator.new(other_rota.reload).call

      start_stand_in(stand_in_member_id: sam.id)

      expect(response).to have_http_status(:created)
      body = response.parsed_body
      stand_in = StandIn.find(body.dig("stand_in", "id"))
      expect(stand_in).to have_attributes(starts_on: today + 1, created_stand_in_member: false, ended_on: nil)
      expect(body["stand_in"]).to include(
        "starts_on" => (today + 1).iso8601, "started" => false,
        "absent_member" => { "id" => raph.id, "name" => raph.name },
        "stand_in_member" => { "id" => sam.id, "name" => "Sam" }
      )
      expect(body["absent_member"]).to include("id" => raph.id)
      expect(body["stand_in_member"]).to include("id" => sam.id)
      expect(body["reverted_covers"]).to eq([])
      expect(Shift.where(assigned_member: raph).future(today)).to all(have_attributes(stand_in_id: stand_in.id))
      expect(other_rota.shifts.where(assigned_member: raph).future(today)).to be_present
    end

    it "creates the stand-in housemate when given a name and phone" do
      start_stand_in(stand_in_member: { name: "Sam", phone_e164: "07400 123999" }, starts_on: (today + 2).iso8601)

      expect(response).to have_http_status(:created)
      sam = group.members.find_by!(name: "Sam")
      expect(sam.phone_e164).to eq("+447400123999")
      expect(StandIn.find_by!(stand_in_member: sam)).to have_attributes(created_stand_in_member: true,
        starts_on: today + 2)
    end

    it "sends the stand-in exactly one text, however many turns it stamps, after commit" do
      expect(raphs_turns.future(today).count).to be > 5

      expect {
        start_stand_in(stand_in_member_id: sam.id)
      }.to have_enqueued_job(SendSmsJob).exactly(:once)

      expect(SmsMessage.where(member: sam).pluck(:kind)).to eq([ "stand_in_welcome" ])
      expect(SmsMessage.where(member: raph)).to be_empty
    end

    it "leaves today's turn with Raph, even starting today" do
      start_stand_in(stand_in_member_id: sam.id, starts_on: today.iso8601)

      expect(response).to have_http_status(:created)
      expect(rota.shifts.find_by!(due_on: today)).to have_attributes(covering_member_id: nil, stand_in_id: nil)
    end

    it "reverts covers Raph had agreed to inside the stand-in, and names them" do
      inside = rota.shifts.find_by!(due_on: today + 4)
      inside.update!(covering_member: raph)
      before_start = rota.shifts.find_by!(due_on: today + 1)
      before_start.update!(covering_member: raph)

      start_stand_in(stand_in_member_id: sam.id, starts_on: (today + 2).iso8601)

      expect(inside.reload.covering_member_id).to be_nil
      expect(before_start.reload.covering_member_id).to eq(raph.id)
      expect(response.parsed_body["reverted_covers"]).to eq([
        { "shift_id" => inside.id, "rota_id" => rota.id, "rota_name" => rota.name,
          "due_on" => (today + 4).iso8601, "reverts_to_member_id" => inside.assigned_member_id,
          "reverts_to_member_name" => inside.assigned_member.name }
      ])
    end

    it "names a reverted cover against the assignee's own stand-in when the assignee is away for it" do
      dan = create(:member, group: group, name: "Dan")
      ciaras_stand_in = StandIn.create!(group: group, absent_member: ciara, stand_in_member: dan,
        starts_on: today + 2, created_stand_in_member: false)
      ciaras_turn = rota.shifts.find_by!(due_on: today + 4)
      expect(ciaras_turn.assigned_member).to eq(ciara)
      ciaras_turn.update!(covering_member: raph)

      start_stand_in(stand_in_member_id: sam.id, starts_on: (today + 2).iso8601)

      expect(response.parsed_body["reverted_covers"]).to contain_exactly(
        a_hash_including("shift_id" => ciaras_turn.id, "reverts_to_member_id" => dan.id, "reverts_to_member_name" => "Dan")
      )
      expect(ciaras_turn.reload).to have_attributes(covering_member_id: dan.id, stand_in_id: ciaras_stand_in.id)
    end

    it "leaves Raph's turns that someone else already covers exactly as they are" do
      covered = raphs_turns.future(today).first
      covered.update!(covering_member: ciara)

      start_stand_in(stand_in_member_id: sam.id)

      expect(covered.reload).to have_attributes(covering_member_id: ciara.id, stand_in_id: nil)
    end

    it "refuses a start date before today" do
      start_stand_in(stand_in_member_id: sam.id, starts_on: (today - 1).iso8601)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("starts_in_the_past")
      expect(StandIn.where(absent_member: raph)).to be_empty
    end

    it "refuses a start date that is not a date" do
      start_stand_in(stand_in_member_id: sam.id, starts_on: "next tuesday")

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("invalid_starts_on")
    end

    it "requires a stand-in housemate" do
      start_stand_in

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("stand_in_member_required")
    end

    it "returns field errors for a new housemate with a bad phone, and creates nothing" do
      start_stand_in(stand_in_member: { name: "Sam", phone_e164: "12345" })

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("validation_failed")
      expect(group.members.where(name: "Sam")).to be_empty
    end

    {
      "a second stand-in for Raph" => [ :already_away, ->(ctx) { ctx.raph }, ->(ctx) { ctx.ciara } ],
      "Sam standing in twice" => [ :stand_in_member_busy, ->(ctx) { ctx.ciara }, ->(ctx) { ctx.sam } ],
      "Sam's stand-in for Ciara while Sam stands in" => [ :absent_member_standing_in, ->(ctx) { ctx.sam }, ->(ctx) { ctx.ciara } ],
      "an away Raph standing in for Ciara" => [ :stand_in_member_away, ->(ctx) { ctx.ciara }, ->(ctx) { ctx.raph } ]
    }.each do |label, (token, absent, stand_in)|
      it "refuses #{label} with #{token}" do
        StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: today + 1,
          created_stand_in_member: false)

        start_stand_in(absent.call(self), stand_in_member_id: stand_in.call(self).id)

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["error"]).to eq(token.to_s)
      end
    end

    it "refuses someone standing in for themselves" do
      start_stand_in(stand_in_member_id: raph.id)

      expect(response.parsed_body["error"]).to eq("same_member")
    end

    it "refuses a stand-in who has left the house" do
      sam.update!(active: false)

      start_stand_in(stand_in_member_id: sam.id)

      expect(response.parsed_body["error"]).to eq("stand_in_member_inactive")
    end

    it "refuses a stand-in for someone who has left the house" do
      raph.update!(active: false)

      start_stand_in(stand_in_member_id: sam.id)

      expect(response.parsed_body["error"]).to eq("absent_member_inactive")
    end
  end

  describe "DELETE /api/members/:id/stand_in" do
    def start!(created: false, starts_on: today + 1)
      start_stand_in(stand_in_member_id: sam.id, starts_on: starts_on.iso8601)
      StandIn.find(response.parsed_body.dig("stand_in", "id")).tap do |stand_in|
        stand_in.update!(created_stand_in_member: created)
      end
    end

    it "ends it today, clears future stamps and keeps today's and past ones" do
      stand_in = start!
      # As if it had run for a week: today's turn and a past turn carry Sam.
      past = create(:shift, rota: rota, due_on: today - 30, assigned_member: raph, covering_member: sam,
        stand_in: stand_in)
      todays = rota.shifts.find_by!(due_on: today)
      todays.update!(covering_member: sam, stand_in: stand_in)

      expect { end_stand_in(stand_in_member_leaves: false) }.not_to have_enqueued_job(SendSmsJob)

      expect(response).to have_http_status(:ok)
      expect(stand_in.reload.ended_on).to eq(today)
      expect(raphs_turns.future(today)).to all(have_attributes(covering_member_id: nil, stand_in_id: nil))
      expect(todays.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
      expect(past.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
      expect(sam.reload).to be_active
      expect(response.parsed_body).to include("stand_in_member_left" => false, "reassigned_shifts" => [],
        "dropped_covers" => [])
      expect(response.parsed_body["stand_in"]).to include("ended_on" => today.iso8601)
    end

    it "leaves a turn Sam handed on with whoever took it" do
      start!
      handed_on = raphs_turns.future(today).first
      handed_on.update!(covering_member: ciara, stand_in: nil)

      end_stand_in(stand_in_member_leaves: false)

      expect(handed_on.reload.covering_member_id).to eq(ciara.id)
    end

    it "removes a stand-in it created by default, and names what that changed" do
      start!(created: true)

      end_stand_in

      expect(response).to have_http_status(:ok)
      expect(sam.reload).not_to be_active
      expect(response.parsed_body["stand_in_member_left"]).to be(true)
      expect(response.parsed_body).to have_key("reassigned_shifts")
    end

    it "keeps an existing housemate by default" do
      start!(created: false)

      end_stand_in

      expect(sam.reload).to be_active
      expect(response.parsed_body["stand_in_member_left"]).to be(false)
    end

    it "is a 404 when Raph has no open stand-in" do
      end_stand_in

      expect(response).to have_http_status(:not_found)
    end
  end

  describe "tenancy" do
    let(:other_group) { create(:group) }
    let(:stranger) { create(:member, group: other_group) }

    it "is a 404 for a member of another house, on start and end" do
      start_stand_in(stranger, stand_in_member_id: sam.id)
      expect(response).to have_http_status(:not_found)

      end_stand_in(stranger)
      expect(response).to have_http_status(:not_found)
    end

    it "is a 404 for a stand-in housemate from another house" do
      start_stand_in(stand_in_member_id: stranger.id)

      expect(response).to have_http_status(:not_found)
      expect(StandIn.where(absent_member: raph)).to be_empty
    end
  end

  describe "the members list" do
    it "names each member's open stand-in, in either role" do
      StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: today - 1,
        created_stand_in_member: true)

      get "/api/members", headers: headers

      rows = response.parsed_body["members"].index_by { |row| row["id"] }
      expect(rows[raph.id]["stand_in"]).to include("role" => "absent", "started" => true,
        "starts_on" => (today - 1).iso8601, "stand_in_member" => { "id" => sam.id, "name" => "Sam" })
      expect(rows[sam.id]["stand_in"]).to include("role" => "stand_in",
        "absent_member" => { "id" => raph.id, "name" => raph.name })
      expect(rows[ciara.id]["stand_in"]).to be_nil
    end
  end

  describe "removing a member during a stand-in" do
    before do
      StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: today + 1,
        created_stand_in_member: false)
      ShiftGenerator.new(rota).call
    end

    it "removing Sam ends the stand-in first, then removes Sam, and says so" do
      delete "/api/members/#{sam.id}", headers: headers

      expect(response).to have_http_status(:ok)
      expect(StandIn.find_by!(absent_member: raph).ended_on).to eq(today)
      expect(raphs_turns.future(today)).to all(have_attributes(covering_member_id: nil))
      expect(response.parsed_body["dropped_covers"]).to eq([])
      expect(response.parsed_body["ended_stand_in"]).to include("absent_member" => { "id" => raph.id, "name" => raph.name })
    end

    it "removing Raph ends the stand-in first and Sam stays" do
      delete "/api/members/#{raph.id}", headers: headers

      expect(response).to have_http_status(:ok)
      expect(StandIn.find_by!(absent_member: raph).ended_on).to eq(today)
      expect(sam.reload).to be_active
      expect(rota.shifts.future(today).where(covering_member: sam)).to be_empty
      expect(response.parsed_body["ended_stand_in"]).to include("stand_in_member" => { "id" => sam.id, "name" => "Sam" })
    end

    it "carries a null ended_stand_in when nobody was standing in" do
      delete "/api/members/#{ciara.id}", headers: headers

      expect(response.parsed_body).to include("ended_stand_in" => nil)
    end
  end
end
