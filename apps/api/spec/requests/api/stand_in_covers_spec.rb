require "rails_helper"

# One-off covers while a stand-in is open: Sam may hand a stamped turn on, nobody may clear a stamp
# into nothing, clearing a one-off cover on Raph's eligible turn re-stamps it to Sam, and a member who
# is absent for a turn cannot be chosen to cover it.
RSpec.describe "Covers during a stand-in" do
  include ActiveJob::TestHelper

  let(:group) { create(:group, workos_organization_id: "org_01FLAT") }
  let(:today) { group.today }
  # Rostered so the house-wide reads show it, anchored past the window so nothing is generated.
  let(:rota) do
    create(:rota, group: group, name: "Kitchen", starts_on: today + 200).tap do |rota|
      create(:rota_position, rota: rota, member: ciara, position: 0)
    end
  end
  let(:raph) { create(:member, group: group, name: "Raph") }
  let(:sam) { create(:member, group: group, name: "Sam") }
  let(:ciara) { create(:member, group: group, name: "Ciara") }
  let!(:stand_in) do
    StandIn.create!(group: group, absent_member: raph, stand_in_member: sam, starts_on: today + 1,
      created_stand_in_member: true)
  end
  let!(:stamped) do
    create(:shift, rota: rota, assigned_member: raph, due_on: today + 5).tap { ShiftGenerator.new(rota).call }.reload
  end

  def admin_headers = workos_headers(org_id: group.workos_organization_id)

  def assign_cover(shift, member, to)
    post "/api/member/shifts/#{shift.id}/cover", params: { covering_member_id: to.id }, headers: member_headers(member)
  end

  def cancel_cover(shift, member)
    delete "/api/member/shifts/#{shift.id}/cover", headers: member_headers(member)
  end

  def override(shift, to)
    patch "/api/shifts/#{shift.id}", params: { covering_member_id: to&.id }, headers: admin_headers
  end

  it "starts from a stamped turn" do
    expect(stamped).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
  end

  describe "the member path" do
    it "lets Sam hand a stamped turn on, which makes it a one-off cover, and does not text Raph" do
      assign_cover(stamped, sam, ciara)

      expect(response).to have_http_status(:ok)
      expect(stamped.reload).to have_attributes(covering_member_id: ciara.id, stand_in_id: nil)
      expect(SmsMessage.cover_notice.where(shift: stamped).pluck(:member_id)).to eq([ ciara.id ])
      expect(response.parsed_body.dig("shift", "stand_in")).to be(false)
    end

    it "refuses to take a stamped turn back into nothing, for Sam and for Raph" do
      [ sam, raph ].each do |member|
        cancel_cover(stamped, member)

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["error"]).to eq("stand_in_turn")
      end
      expect(stamped.reload.stand_in_id).to eq(stand_in.id)
    end

    it "lets Sam, not Raph, take back a turn Sam handed on, and re-stamps it to Sam" do
      assign_cover(stamped, sam, ciara)

      cancel_cover(stamped, raph)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("away_for_turn")

      cancel_cover(stamped, sam)
      expect(response).to have_http_status(:ok)
      expect(stamped.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
      expect(response.parsed_body.dig("shift", "stand_in")).to be(true)
    end

    it "refuses Raph as the cover for a turn inside the stand-in, but not one before it" do
      inside = create(:shift, rota: rota, assigned_member: ciara, due_on: today + 2)
      before = create(:shift, rota: rota, assigned_member: ciara, due_on: today + 1)
      stand_in.update!(starts_on: today + 2)

      assign_cover(inside, ciara, raph)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("cover_away")

      assign_cover(before, ciara, raph)
      expect(response).to have_http_status(:ok)
    end

    it "resolves the flags the way the guards do" do
      get "/api/member/shifts", headers: member_headers(sam)
      row = response.parsed_body["shifts"].find { |shift| shift["id"] == stamped.id }
      expect(row).to include("stand_in" => true, "can_assign_cover" => true, "can_cancel_cover" => false)

      get "/api/member/shifts", headers: member_headers(raph)
      row = response.parsed_body["shifts"].find { |shift| shift["id"] == stamped.id }
      expect(row).to include("stand_in" => true, "can_assign_cover" => false, "can_cancel_cover" => false)

      stamped.update!(covering_member: ciara, stand_in: nil)

      get "/api/member/schedule", headers: member_headers(sam)
      row = response.parsed_body["shifts"].find { |shift| shift["id"] == stamped.id }
      expect(row).to include("stand_in" => false, "can_cancel_cover" => true)

      get "/api/member/schedule", headers: member_headers(raph)
      row = response.parsed_body["shifts"].find { |shift| shift["id"] == stamped.id }
      expect(row).to include("can_cancel_cover" => false)
    end
  end

  describe "member payloads" do
    it "names the stand-in and since when on an away member's schedule, once it has started" do
      get "/api/member/schedule", headers: member_headers(raph)
      expect(response.parsed_body["away"]).to be_nil

      stand_in.update!(starts_on: today)
      get "/api/member/schedule", headers: member_headers(raph)
      expect(response.parsed_body["away"]).to eq(
        "since" => today.iso8601, "stand_in_member" => { "id" => sam.id, "name" => "Sam" }
      )

      get "/api/member/schedule", headers: member_headers(sam)
      expect(response.parsed_body["away"]).to be_nil
    end

    it "carries away_from on member refs, so the page can leave an absent member out of a turn's candidates" do
      get "/api/member/schedule", headers: member_headers(ciara)
      people = response.parsed_body["members"].index_by { |member| member["id"] }
      expect(people[raph.id]).to include("away_from" => (today + 1).iso8601)
      expect(people[sam.id]).to include("away_from" => nil)

      get "/api/member/shifts", headers: member_headers(ciara)
      candidates = response.parsed_body["coverable_members"].index_by { |member| member["id"] }
      expect(candidates[raph.id]).to include("away_from" => (today + 1).iso8601)
    end
  end

  describe "the admin override" do
    it "re-stamps a cleared one-off cover on Raph's eligible turn to Sam" do
      stamped.update!(covering_member: ciara, stand_in: nil)

      override(stamped, nil)

      expect(response).to have_http_status(:ok)
      expect(stamped.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
      expect(response.parsed_body.dig("shift", "stand_in")).to be(true)
    end

    it "clearing a future stamped turn leaves it with Sam" do
      override(stamped, nil)

      expect(response).to have_http_status(:ok)
      expect(stamped.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
    end

    it "writes a stamp when it puts Sam back on Raph's eligible turn" do
      stamped.update!(covering_member: ciara, stand_in: nil)

      override(stamped, sam)

      expect(stamped.reload).to have_attributes(covering_member_id: sam.id, stand_in_id: stand_in.id)
    end

    it "refuses Raph as the cover for a turn inside the stand-in" do
      ciaras = create(:shift, rota: rota, assigned_member: ciara, due_on: today + 3)

      override(ciaras, raph)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("member_away")
    end

    describe "today's stamped turn" do
      let(:todays) do
        stand_in.update!(starts_on: today)
        create(:shift, rota: rota, assigned_member: raph, due_on: today, covering_member: sam, stand_in: stand_in)
      end

      it "may go to a different housemate, as a one-off cover" do
        override(todays, ciara)

        expect(response).to have_http_status(:ok)
        expect(todays.reload).to have_attributes(covering_member_id: ciara.id, stand_in_id: nil)
      end

      it "cannot be cleared, because that would hand it to someone who is away" do
        override(todays, nil)

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["error"]).to eq("stand_in_turn_today")
        expect(todays.reload.stand_in_id).to eq(stand_in.id)
      end

      it "cannot be cleared once it is a one-off cover either, while Raph is away" do
        stand_in.update!(starts_on: today - 1)
        override(todays, ciara)

        override(todays, nil)

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["error"]).to eq("stand_in_turn_today")
        expect(todays.reload.responsible_member).to eq(ciara)
      end

      it "can be cleared back to Raph once the stand-in has ended" do
        StandInEnd.new(stand_in, stand_in_member_leaves: false).call

        override(todays, nil)

        expect(response).to have_http_status(:ok)
        expect(todays.reload.responsible_member).to eq(raph)
      end
    end

    it "carries the stand-in flag on shift payloads" do
      get "/api/shifts", headers: admin_headers

      row = response.parsed_body["shifts"].find { |shift| shift["id"] == stamped.id }
      expect(row).to include("stand_in" => true, "covered" => true)
    end
  end
end
