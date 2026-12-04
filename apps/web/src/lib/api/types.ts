// The one place the payload types live. Every UI ticket imports from here rather
// than re-declaring a shape and letting it drift from Rails.
//
// These mirror the hand-written serializers in apps/api (which return plain
// hashes precisely so the web app can type off them). Two conventions worth
// stating once:
//
//   - Dates and timestamps arrive as strings, never `Date`. A day is `YYYY-MM-DD`
//     (e.g. `due_on`, `starts_on`); a timestamp is ISO 8601 (e.g. `sent_at`).
//     Format them through `src/lib/date.ts`, never `new Date(...).toLocale…` in a
//     component — the whole product is made of dates and an unpinned zone throws a
//     hydration mismatch.
//   - `… | null` appears only where the column or association is genuinely
//     nullable. A shift always has an `assigned_member`; only `covering_member` is
//     optional.

// ---------------------------------------------------------------------------
// Shared references
// ---------------------------------------------------------------------------

/** A member reduced to what a label needs. Used across shifts, covers and the SMS log. */
export interface MemberRef {
  id: number;
  name: string;
}

// ---------------------------------------------------------------------------
// Admin identity — GET /api/me
// ---------------------------------------------------------------------------

/** The signed-in admin, as Rails resolved them from the WorkOS token. */
export interface AuthUser {
  id: number;
  workos_user_id: string;
  email: string;
  /**
   * NULLABLE. `users.name` carries no NOT NULL and an AuthKit access token has no
   * `name` claim unless the WorkOS JWT template was configured to add one, so
   * Rails serves whatever it was given — which may be nothing. Nothing renders
   * this today; typed honestly so that the first thing which does is made to
   * decide what it says instead, rather than printing "undefined"
   * (https://linear.app/bloombase/issue/BLO-1694).
   */
  name: string | null;
}

/** The group the token named. `timezone` here is the raw value; `Group` adds the confirmed flags. */
export interface MeGroup {
  id: number;
  workos_organization_id: string;
  name: string;
  timezone: string;
}

/** GET /api/me — returned at the top level (no wrapper key). Proves the whole auth path in one call. */
export interface Me {
  user: AuthUser;
  group: MeGroup;
  role: string;
}

// ---------------------------------------------------------------------------
// Group — /api/group
// ---------------------------------------------------------------------------

/**
 * The group's settings. `timezone_confirmed` is the load-bearing flag: false means
 * the system guessed UTC on provisioning and no human has confirmed it, which is
 * what the dashboard's timezone warning hangs off.
 */
export interface Group {
  id: number;
  name: string;
  slug: string;
  timezone: string;
  timezone_confirmed: boolean;
  timezone_confirmed_at: string | null;
  /** The house calendar link, when an admin has connected one (BLO-1667). Never the link itself. */
  calendar: CalendarSummary | null;
}

/** PATCH /api/group carries a warning (not a block) when the timezone actually moves. */
export interface TimezoneChangeWarning {
  timezone_changed: true;
  detail: string;
}

/** GET and PATCH /api/group. `warning` is present only on a PATCH that moved the timezone. */
export interface GroupResponse {
  group: Group;
  warning?: TimezoneChangeWarning;
}

export interface GroupUpdateParams {
  name?: string;
  /** Sending `timezone` at all is the human confirming it, even if unchanged — Rails stamps the flag. */
  timezone?: string;
}

// ---------------------------------------------------------------------------
// House calendar: /api/group/calendar (BLO-1667)
// ---------------------------------------------------------------------------

/**
 * What the admin sees of a connected calendar. `masked_url` is the only form of
 * the link that ever leaves Rails; the raw iCal URL is a credential and stays
 * server-side. `failing` is the flag the card's warning state hangs off.
 */
export interface CalendarSummary {
  calendar_name: string | null;
  masked_url: string;
  events_count: number;
  /** Events still waiting on a verdict from the model; the card says so while this is above zero. */
  unclassified_count: number;
  last_synced_at: string | null;
  last_error: string | null;
  failing: boolean;
}

export type CalendarEventKind = "event" | "away";

export interface CalendarEventItem {
  id: number;
  title: string;
  /** Civil dates in the group's calendar, inclusive. */
  starts_on: string;
  ends_on: string;
  all_day: boolean;
  /** "HH:MM" wall-clock start in the group's zone; null for all-day entries. */
  start_time: string | null;
  kind: CalendarEventKind;
  member_ids: number[];
}

/**
 * What the admin surfaces return: an event plus the model's one-line reason for its verdict. Members
 * get `CalendarEventItem` without it, which is the shape spec section 13 pins.
 */
export interface CalendarEventPreviewItem extends CalendarEventItem {
  reason: string | null;
}

export interface CalendarConnectResponse {
  calendar: CalendarSummary;
  events_preview: CalendarEventPreviewItem[];
}

export interface CalendarSyncResponse {
  calendar: CalendarSummary;
}

export interface CalendarEventsResponse {
  events: CalendarEventPreviewItem[];
}

// ---------------------------------------------------------------------------
// Members — /api/members
// ---------------------------------------------------------------------------

/**
 * A person who takes turns. `access_token` is the member's magic-link token,
 * deliberately exposed on the ADMIN API so an admin can copy or re-text the link —
 * it is not a secret from the admin. `contactable` folds "active and not opted
 * out" into the one boolean the UI acts on.
 */
export interface Member {
  id: number;
  name: string;
  phone_e164: string;
  active: boolean;
  contactable: boolean;
  sms_opted_out_at: string | null;
  access_token: string;
  /** Their open stand-in in either role, or null. */
  stand_in: MemberStandIn | null;
}

/** An arrangement where `stand_in_member` does `absent_member`'s turns until an admin ends it. */
export interface StandIn {
  id: number;
  starts_on: string;
  ended_on: string | null;
  /** starts_on is on or before the house's today. */
  started: boolean;
  /** True when the start action created the stand-in member; the end dialog's default for "leaving too". */
  created_stand_in_member: boolean;
  absent_member: MemberRef;
  stand_in_member: MemberRef;
}

/** A stand-in as seen from one member's row: `absent` on the away member, `stand_in` on the other. */
export interface MemberStandIn extends StandIn {
  role: "absent" | "stand_in";
}

/** POST /api/members/:id/stand_in. Exactly one of the two ways of naming the stand-in member. */
export type StandInStartParams = {
  starts_on?: string;
} & (
  | { stand_in_member_id: number; stand_in_member?: never }
  | { stand_in_member: MemberCreateParams; stand_in_member_id?: never }
);

export interface StandInStartResponse {
  stand_in: StandIn;
  absent_member: Member;
  stand_in_member: Member;
  /** Covers the absent member had agreed to take, handed back to the turn's owner. */
  reverted_covers: DroppedMemberCover[];
}

/** DELETE /api/members/:id/stand_in. */
export interface StandInEndResponse {
  stand_in: StandIn;
  absent_member: Member;
  stand_in_member: Member;
  stand_in_member_left: boolean;
  reassigned_shifts: ReassignedShift[];
  dropped_covers: DroppedMemberCover[];
}

export interface MembersResponse {
  members: Member[];
}

export interface MemberResponse {
  member: Member;
}

export interface MemberCreateParams {
  name: string;
  phone_e164: string;
}

export type MemberUpdateParams = Partial<MemberCreateParams>;

/** One future turn the removed member gave up, resolved to whoever holds it now (or nobody). */
export interface ReassignedShift {
  rota_id: number;
  rota_name: string;
  due_on: string;
  now_assigned_member_id: number | null;
  now_assigned_member_name: string | null;
}

/** One cover the removed member had agreed to, now reverted to the shift's assignee. */
export interface DroppedMemberCover {
  shift_id: number;
  rota_id: number;
  rota_name: string;
  due_on: string;
  reverts_to_member_id: number;
  reverts_to_member_name: string;
}

/**
 * DELETE /api/members/:id. Deactivation, never destruction — and it names exactly
 * what moved: the turns redistributed and the covers undone, so "remove Alice" is
 * never a silent reshuffle.
 */
export interface MemberRemovalResponse {
  member: Member;
  reassigned_shifts: ReassignedShift[];
  dropped_covers: DroppedMemberCover[];
  /** Removing either person in a stand-in ends it first. */
  ended_stand_in: StandIn | null;
}

// ---------------------------------------------------------------------------
// Rotas — /api/rotas (+ positions, preview)
// ---------------------------------------------------------------------------

export type IntervalUnit = "day" | "week" | "month";

/** One roster row. The order across a rota's positions IS the rotation. */
export interface RotaPositionEntry {
  member_id: number;
  name: string;
  position: number;
}

/**
 * One text a rota sends per shift. `days_before` is signed: positive is before the
 * shift day, 0 is on the day, negative is after (-1 is the next day).
 */
export interface RotaReminder {
  id: number;
  days_before: number;
  message_template: string;
}

/**
 * A rota: a named job, its schedule, its reminders, and its ordered roster. `draft`
 * is derived from the roster (a rota with no positions), never stored.
 */
export interface Rota {
  id: number;
  name: string;
  starts_on: string;
  interval_count: number;
  interval_unit: IntervalUnit;
  send_hour: number;
  /** Ordered days_before descending, then id. */
  reminders: RotaReminder[];
  active: boolean;
  draft: boolean;
  positions: RotaPositionEntry[];
}

export interface RotasResponse {
  rotas: Rota[];
}

/**
 * One shift affected by a regeneration, resolved to names. Shared shape between a
 * schedule-change warning (what confirming WOULD drop) and a regeneration outcome
 * (what it DID drop).
 */
export interface DroppedCover {
  shift_id: number;
  due_on: string;
  assigned_member_id: number;
  assigned_member_name: string;
  covering_member_id: number;
  covering_member_name: string;
}

/** What a schedule change would cost. Arrives on the `confirmation_required` error's `warning`. */
export interface ScheduleChangeWarning {
  future_shifts: number;
  dropped_covers: DroppedCover[];
}

/** What a regeneration actually did. `deleted`/`inserted` are shift counts. */
export interface RegenerationOutcome {
  deleted: number;
  inserted: number;
  dropped_covers: DroppedCover[];
}

/** POST and PATCH /api/rotas/:id, and PATCH after a confirmed schedule change carries `regeneration`. */
export interface RotaResponse {
  rota: Rota;
  regeneration?: RegenerationOutcome;
}

/** PUT /api/rotas/:id/positions always regenerates (a roster change preserves covers). */
export interface RotaPositionsResponse {
  rota: Rota;
  regeneration: RegenerationOutcome;
}

/** POST /api/rotas/:id/preview_message — the live message preview, rendered through the real sender. */
export interface RotaPreviewResponse {
  preview: string;
  member: Member;
  due_on: string;
}

export interface RotaReminderParams {
  /** Present to update that reminder; absent to create one. */
  id?: number;
  days_before: number;
  message_template: string;
}

export interface RotaWriteParams {
  name?: string;
  starts_on?: string;
  interval_count?: number;
  interval_unit?: IntervalUnit;
  send_hour?: number;
  active?: boolean;
  /** The full list: reminders left out are deleted. Omit the key to leave them alone. */
  reminders?: RotaReminderParams[];
}

export interface RotaPreviewParams {
  /** Preview the in-progress template, not only what was last saved. */
  message_template?: string;
  /** Render as a specific member; defaults to the first on the roster. */
  member_id?: number;
  /** So `{{days_until}}` reads as it would for this reminder. Defaults to 0. */
  days_before?: number;
}

// ---------------------------------------------------------------------------
// Shifts — /api/rotas/:rota_id/shifts and /api/shifts (reads), /api/shifts/:id (override)
// ---------------------------------------------------------------------------

/**
 * One turn, admin view. `responsible_member` resolves `covering_member ||
 * assigned_member` — the single question the reminder job, calendar and this
 * screen all ask — so the client never re-implements the precedence.
 */
export interface Shift {
  id: number;
  rota_id: number;
  due_on: string;
  covered: boolean;
  assigned_member: MemberRef;
  covering_member: MemberRef | null;
  responsible_member: MemberRef;
  /** The cover is a stand-in stamp, not a one-off cover agreed between housemates. */
  stand_in: boolean;
}

export interface ShiftsResponse {
  shifts: Shift[];
}

/**
 * One turn as the HOUSE-WIDE read answers it: a `Shift` plus the name of the rota it belongs to.
 *
 * The nested per-rota read does not carry the name and does not need to, since the caller asked
 * about one rota. A caller reading the whole house does need it, and the name has to arrive WITH
 * the shift: resolving it against a separately fetched rotas list silently dropped every turn of a
 * rota whose state moved between the two calls (BLO-1697).
 */
export interface GroupShift extends Shift {
  rota_name: string;
}

export interface GroupShiftsResponse {
  shifts: GroupShift[];
}

export interface ShiftResponse {
  shift: Shift;
}

/** PATCH /api/shifts/:id — the admin override. `null` clears the cover; an id sets it. */
export interface ShiftUpdateParams {
  covering_member_id: number | null;
}

// ---------------------------------------------------------------------------
// SMS delivery log — /api/sms_messages
// ---------------------------------------------------------------------------

export type SmsKind = "reminder" | "cover_notice" | "member_login" | "stand_in_welcome";

/**
 * The carrier's delivery status (queued, sending, sent, delivered, undelivered,
 * failed, …). Left as a string rather than a union so a new carrier state can't
 * make a valid log row fail to type.
 */
export type SmsStatus = string;

/** Enough of the shift to say which reminder a log row was, without a second lookup. */
export interface SmsMessageShiftRef {
  id: number;
  rota_id: number;
  rota_name: string;
  due_on: string;
}

export interface SmsMessage {
  id: number;
  kind: SmsKind;
  status: SmsStatus;
  error_code: string | null;
  days_before: number | null;
  body: string;
  twilio_sid: string | null;
  sent_at: string | null;
  created_at: string;
  member: MemberRef;
  shift: SmsMessageShiftRef | null;
}

export interface SmsMessagesResponse {
  sms_messages: SmsMessage[];
}

export interface SmsMessagesQuery {
  status?: SmsStatus;
  kind?: SmsKind;
  member_id?: number;
  rota_id?: number;
  /** Server caps at 500; defaults to 100. */
  limit?: number;
}

// ---------------------------------------------------------------------------
// Member magic-link path — /api/member/*
// ---------------------------------------------------------------------------

/**
 * One upcoming turn as a MEMBER sees it. `can_assign_cover` / `can_cancel_cover`
 * are resolved server-side for this member, so the page shows only the buttons the
 * API would accept — never an action it would then reject.
 */
export interface MemberShift {
  id: number;
  rota_id: number;
  rota_name: string;
  due_on: string;
  covered: boolean;
  assigned_member: MemberRef;
  covering_member: MemberRef | null;
  responsible_member: MemberRef;
  can_assign_cover: boolean;
  can_cancel_cover: boolean;
  /** The cover is a stand-in stamp. Never cancellable; it can still be handed on. */
  stand_in: boolean;
}

/**
 * The first day a housemate is absent for, or null. Leave them out of the cover
 * candidates for any turn due on or after it.
 */
export interface AwayFrom {
  away_from: string | null;
}

/** GET /api/member/shifts — this member's upcoming shifts and the people they could ask to cover. */
export interface MemberShiftsResponse {
  member: MemberRef;
  shifts: MemberShift[];
  coverable_members: (MemberRef & AwayFrom)[];
  // BLO-1064: this response will carry the group's `timezone` so the member page's
  // relative dates resolve in the group's own zone; until then the page uses the
  // app-wide Europe/London pin, the same reference every other screen uses.
}

/** POST and DELETE /api/member/shifts/:id/cover return the updated shift. */
export interface MemberCoverResponse {
  shift: MemberShift;
}

/**
 * A housemate as the member page sees them. `contactable` folds "active and not
 * opted out" into the one boolean the UI acts on: an opted-out housemate still
 * appears in the people strip (they live here) but cannot be handed a shift,
 * because the cover action would reject them.
 */
export interface ScheduleMember extends MemberRef, AwayFrom {
  contactable: boolean;
}

/** The viewer's own stand-in, once it has started. */
export interface MemberAway {
  since: string;
  stand_in_member: MemberRef;
}

/** A rota reduced to what a filter chip needs. */
export interface RotaRef {
  id: number;
  name: string;
}

/**
 * GET /api/member/schedule — the whole house's upcoming rota in one payload.
 *
 * `today` is the GROUP's calendar date, not the browser's and not the server's:
 * every week boundary and every "in 3 days" on this page is measured from it.
 * `shifts` covers every active, rostered rota, not only the viewer's turns, and
 * each shift's `can_assign_cover` / `can_cancel_cover` are resolved for the
 * VIEWER, so the page shows only the buttons the API would accept.
 */
export interface MemberScheduleResponse {
  /** The group's today, as a civil date (YYYY-MM-DD). */
  today: string;
  /** The group's IANA timezone, e.g. "Europe/London". */
  timezone: string;
  member: MemberRef;
  /** Every active member of the group, including the viewer, ordered by name. */
  members: ScheduleMember[];
  /** The group's active, non-draft rotas, ordered by name. */
  rotas: RotaRef[];
  /** Every shift of those rotas with due_on >= today, by due date then rota name. */
  shifts: MemberShift[];
  /**
   * The house calendar's entries with ends_on >= today, by starts_on then start_time.
   * Empty when no calendar is connected, so the feed never has to ask whether there
   * is one. Titles are as the source calendar stored them, not the normalised form.
   */
  events: CalendarEventItem[];
  /**
   * Show the viewer a link to /dashboard. A display hint set by hand; it grants
   * nothing, because /dashboard is behind WorkOS sign-in.
   */
  dashboard_link: boolean;
  /** Set when the viewer is away and someone is standing in for them. */
  away: MemberAway | null;
}

// ---------------------------------------------------------------------------
// Super admin
// ---------------------------------------------------------------------------

/**
 * GET /api/super_admin/overview lives in ./super-admin-overview.ts, not here.
 *
 * It is the one payload in this app that is PARSED rather than cast — every
 * figure on that page is derived, so a key Rails renamed renders as a plausible
 * zero rather than an obvious blank. Its types are inferred from the zod schema
 * that does the parsing, and a type restated here would be a second answer to
 * the same question. Import `SuperAdminOverview` from ./super-admin-overview.
 */
