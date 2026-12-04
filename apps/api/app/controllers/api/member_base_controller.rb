module Api
  # Every member magic-link endpoint inherits from here. It is the twin of Api::BaseController, but
  # for the member path: authentication is by member token (MemberAuthenticatable), not a WorkOS JWT,
  # and there is no tenant scoping to inherit because a member IS a single tenant-bound record — every
  # query roots in `current_member`, which cannot reach another group.
  #
  # NOTE the controllers are Api::MemberShiftsController and Api::MemberCoversController, flat under
  # Api, rather than nested under an Api::Member module. An `Api::Member` module would shadow the
  # ::Member model constant inside these controllers (Ruby resolves `Member` up the lexical nesting
  # and would find the module first), so a bare `Member.find_by(...)` would silently mean the module.
  # Keeping the namespace flat removes that trap entirely.
  class MemberBaseController < ApplicationController
    # Never routed to directly; it exists to be inherited from.
    abstract!

    include MemberAuthenticatable

    # After authentication, so every event from a member request says which house and which member
    # row it came from (never the token). Declared before answer_paused_house so a paused house's
    # quiet notice is tagged too.
    before_action :tag_sentry_scope

    # After authentication, because until the token has resolved to a member there is no house to ask
    # (BLO-1675). A housemate's link goes on working while an operator has the house paused — the
    # link is not what was suspended — but there is nothing behind it to show, so the page gets a
    # quiet notice instead of a rota.
    before_action :answer_paused_house

    # A shift id that does not belong to this member's group is indistinguishable, to them, from an id
    # that never existed: 404, never 403, so the member path leaks nothing about other houses' shifts.
    rescue_from ActiveRecord::RecordNotFound do
      render json: { error: "not_found" }, status: :not_found
    end

    private

    def answer_paused_house
      return unless current_member&.group&.suspended?

      render_paused_house
    end

    # 200 and `{ paused: true }`, not an error. A housemate did nothing wrong and has no way to act
    # on it, so the member path says what is true in the quietest shape that can be rendered as a
    # notice: the key is absent unless the house is paused, and the house's name rides along because
    # a page that cannot name the house it is telling you about reads like a broken link.
    #
    # Api::MemberCoversController overrides this. A cover is a WRITE, and a write that is refused has
    # to be refused in a way the page can tell apart from one that succeeded.
    def render_paused_house
      render json: { paused: true, house: { name: current_member.group.name } }
    end

    # No user: a member has no identity we want in Sentry. The group is what makes an event
    # actionable, and member_id is an integer row id, never the token that would let anyone holding
    # the event log in as them.
    def tag_sentry_scope
      Sentry.set_tags(group_id: current_member.group_id, member_id: current_member.id, surface: "member")
    end

    # The one JSON shape for a shift, shared by the list and by the cover actions so a shift reads the
    # same everywhere. `today` is passed in so a list of shifts resolves the group's "today" once
    # rather than per row.
    def serialize_shift(shift, today: current_member.group.today)
      future = shift.due_on > today

      {
        id: shift.id,
        rota_id: shift.rota_id,
        rota_name: shift.rota.name,
        due_on: shift.due_on.iso8601,
        covered: shift.covered?,
        stand_in: shift.stamped?,
        assigned_member: member_ref(shift.assigned_member),
        covering_member: shift.covering_member && member_ref(shift.covering_member),
        responsible_member: member_ref(shift.responsible_member),
        # The two cover rules, resolved for THIS member so the page can show the right button and
        # never offer an action the API would reject. Assign: rule 1, whoever is currently
        # responsible may hand it on. Cancel: rule 2, the original assignee (or their stand-in, while
        # they are absent for the turn) may take back a one-off cover; a stamp cannot be taken back.
        can_assign_cover: future && shift.responsible_member.id == current_member.id,
        can_cancel_cover: future && shift.covered? && !shift.stamped? && taker_id(shift) == current_member.id
      }
    end

    # Who may take back a one-off cover on this turn.
    def taker_id(shift)
      stand_in = StandIn.absent_for(shift.assigned_member_id, shift.due_on, among: open_stand_ins)
      stand_in ? stand_in.stand_in_member_id : shift.assigned_member_id
    end

    # The house's open stand-ins, loaded once per request.
    def open_stand_ins
      @open_stand_ins ||= StandIn.open.where(group_id: current_member.group_id).includes(:stand_in_member).to_a
    end

    # The date from which this member is absent for turns, so the page can leave them out of the
    # candidates for those turns. Nil when they have no open stand-in.
    def away_from(member)
      open_stand_ins.find { |stand_in| stand_in.absent_member_id == member.id }&.starts_on&.iso8601
    end

    def member_ref(member)
      { id: member.id, name: member.name }
    end
  end
end
