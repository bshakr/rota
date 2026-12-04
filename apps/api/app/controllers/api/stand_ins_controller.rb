module Api
  # POST and DELETE /api/members/:member_id/stand_in: start and end a stand-in for the absent member.
  # Both members are looked up through the admin's group, so an id from another house is a 404.
  class StandInsController < BaseController
    ERROR_MESSAGES = {
      starts_in_the_past: "A stand-in can't start before today.",
      invalid_starts_on: "The start date isn't a date.",
      stand_in_member_required: "Choose a housemate or enter a new person to stand in.",
      absent_member_inactive: "This housemate has left the house.",
      already_away: "This housemate already has a stand-in.",
      absent_member_standing_in: "This housemate is standing in for someone else.",
      stand_in_member_busy: "That person is already standing in for someone else.",
      stand_in_member_away: "That person is away with their own stand-in.",
      stand_in_member_inactive: "That person has left the house.",
      same_member: "Someone can't stand in for themselves.",
      stand_in_conflict: "Someone else just changed this stand-in. Refresh and try again.",
      validation_failed: "This stand-in can't be set up."
    }.freeze

    def create
      absent = group_scope(:members).find(params[:member_id])
      starts_on = parse_starts_on
      return render_error(:invalid_starts_on) if starts_on.nil?

      existing = group_scope(:members).find(params[:stand_in_member_id]) if params[:stand_in_member_id].present?
      new_member = new_member_params if params[:stand_in_member].present?
      return render_error(:stand_in_member_required) if existing.nil? == new_member.nil?

      result = StandInStart.new(absent_member: absent, starts_on: starts_on, stand_in_member: existing,
        new_member: new_member).call
      return render_error(result.error) unless result.ok?

      stand_in = result.stand_in
      render json: {
        stand_in: StandInSerializer.one(stand_in),
        absent_member: MemberSerializer.one(stand_in.absent_member.reload),
        stand_in_member: MemberSerializer.one(stand_in.stand_in_member.reload),
        reverted_covers: result.reverted_covers
      }, status: :created
    end

    def destroy
      absent = group_scope(:members).find(params[:member_id])
      stand_in = StandIn.open.find_by!(absent_member_id: absent.id)
      result = StandInEnd.new(stand_in, stand_in_member_leaves: leaves_param).call

      render json: {
        stand_in: StandInSerializer.one(result.stand_in),
        absent_member: MemberSerializer.one(stand_in.absent_member.reload),
        stand_in_member: MemberSerializer.one(stand_in.stand_in_member.reload),
        stand_in_member_left: result.stand_in_member_left,
        reassigned_shifts: result.reassigned,
        dropped_covers: result.dropped_covers
      }
    end

    private

    # Absent means tomorrow on the house's calendar; anything else must be an ISO date.
    def parse_starts_on
      return current_group.today + 1 if params[:starts_on].blank?

      Date.iso8601(params[:starts_on].to_s)
    rescue Date::Error
      nil
    end

    def new_member_params
      params.require(:stand_in_member).permit(:name, :phone_e164).to_h
    end

    # nil keeps StandInEnd's default.
    def leaves_param
      return if params[:stand_in_member_leaves].nil?

      ActiveModel::Type::Boolean.new.cast(params[:stand_in_member_leaves])
    end

    def render_error(code)
      render_problem(code.to_s, :unprocessable_content, message: ERROR_MESSAGES.fetch(code))
    end
  end
end
