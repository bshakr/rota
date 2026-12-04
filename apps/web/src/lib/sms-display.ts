// The words a delivery log puts on screen, and the values its filters offer.
// Kept out of the components — and unit tested — because "explain the carrier
// error in human terms" is the whole point of this screen, and a mistranslated
// code is worse than a bare one.
//
// It sits in `lib/` rather than beside the house's own /sms page because TWO
// screens render the same rows: the house's log, and the operator's redacted view
// of one house's log on the group page
// (https://linear.app/bloombase/issue/BLO-1680). Same statuses, same kinds, same
// carrier codes — a second copy of any of them is how an operator ends up reading
// a different explanation of a failure than the admin who reported it.

import type { SmsKind, SmsStatus } from "@/lib/api/types";

/**
 * Which Badge variant carries a status. These are the status stickers the design
 * system already defines (see /styleguide); no new colour is invented here.
 * Delivered is MINT (done), queued and sent are SKY (on its way), sending is
 * LEMON (happening now), failed is BLUSH (went wrong). `sending` is the
 * in-flight waypoint and `pending` the claimed-but-unsent row, so both read as
 * "not done yet" rather than success or failure.
 */
export type StatusTone = "success" | "warning" | "info" | "destructive" | "secondary";

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  delivered: { label: "Delivered", tone: "success" },
  sent: { label: "Sent", tone: "info" },
  pending: { label: "Queued", tone: "info" },
  sending: { label: "Sending", tone: "warning" },
  failed: { label: "Failed", tone: "destructive" },
};

/**
 * A status to its badge. `SmsStatus` is a bare string on purpose (a new carrier
 * state must never make a valid row fail to render), so an unknown value falls
 * back to a neutral badge showing the raw text rather than throwing.
 */
export function statusDisplay(status: SmsStatus): { label: string; tone: StatusTone } {
  return STATUS[status] ?? { label: status, tone: "secondary" };
}

/**
 * The wash a failed message wears, across BOTH of its rows.
 *
 * Blush is the design system's "went wrong" sticker, used here at low strength
 * so a tinted row reads as a marked row and not as an alert. It lives beside the
 * status words rather than in either page because the house's own log and the
 * operator's redacted view of it both render the same failures: two copies of
 * the same class string is how one screen ends up marking a failure the other
 * does not. No left rail — Soft Clay has no accent-bordered surfaces, so the
 * tint carries it alone.
 */
export const FAILED_ROW = "bg-blush/25 hover:bg-blush/40";

/**
 * What the two dropdown filters offer, and — the same list read the other way —
 * what a page will accept out of a query string.
 *
 * ONE list each, because a filter bar offering a value the page then validates
 * away is a control that silently does nothing. The order here is the order the
 * menu shows: statuses run from the happy end to the failed one, kinds from the
 * text a housemate asked for to the ones the house sends.
 *
 * Statuses are the five `SmsMessage::STATUSES` Rails writes. `statusDisplay`
 * above still tolerates a status that is not on this list — a new carrier state
 * must render rather than throw — but the FILTER will not offer it, because Rails
 * would match nothing and the operator would read an empty log as "no texts".
 */
export const SMS_STATUS_OPTIONS: readonly { value: SmsStatus; label: string }[] = [
  { value: "delivered", label: "Delivered" },
  { value: "sent", label: "Sent" },
  { value: "sending", label: "Sending" },
  { value: "pending", label: "Queued" },
  { value: "failed", label: "Failed" },
];

export const SMS_KIND_OPTIONS: readonly { value: SmsKind; label: string }[] = [
  { value: "member_login", label: "Personal link" },
  { value: "reminder", label: "Reminder" },
  { value: "cover_notice", label: "Cover notice" },
  { value: "stand_in_welcome", label: "Stand-in welcome" },
];

const STATUS_VALUES = new Set<string>(SMS_STATUS_OPTIONS.map((option) => option.value));
const KIND_VALUES = new Set<string>(SMS_KIND_OPTIONS.map((option) => option.value));

/** Is this a status the log may be narrowed by? Guards a hand-edited query string. */
export function isKnownSmsStatus(value: string | undefined): value is SmsStatus {
  return value !== undefined && STATUS_VALUES.has(value);
}

/** Is this a kind the log may be narrowed by? */
export function isKnownSmsKind(value: string | undefined): value is SmsKind {
  return value !== undefined && KIND_VALUES.has(value);
}

const KIND_LABELS: Record<string, string> = Object.fromEntries(
  SMS_KIND_OPTIONS.map((option) => [option.value, option.label]),
);

/**
 * A message kind in human words, off the SAME list the filter menu offers — one
 * spelling of "Cover notice" in the product, not two.
 *
 * Takes a bare string as well as a `SmsKind`, because the operator's log parses
 * `kind` as a string on purpose: a fourth kind Rails learns to send must render
 * rather than blank the console. An unmapped kind prints its own raw value, the
 * same degradation `statusDisplay` makes, rather than being quietly labelled as
 * one of the three we happen to know.
 */
export function kindDisplay(kind: SmsKind | string): string {
  return KIND_LABELS[kind] ?? kind;
}

/** What a text with no shift is about, for the column that otherwise names the rota and day. */
export function shiftlessDisplay(kind: SmsKind | string): { title: string; subtitle: string | null } {
  if (kind === "stand_in_welcome") return { title: "Stand-in welcome", subtitle: "Stand-in set up" };
  return { title: "Personal link", subtitle: null };
}

/**
 * A reminder is identified by how many days before the shift it was meant to
 * land. 0 is "on the day" and a negative number is after it. `null` only ever
 * appears on a cover notice (which carries no offset), so this returns null and
 * the caller shows nothing.
 */
export function reminderTiming(daysBefore: number | null): string | null {
  if (daysBefore === null) return null;
  if (daysBefore === 0) return "on the day";
  const days = Math.abs(daysBefore);
  const side = daysBefore > 0 ? "before" : "after";
  return `${days} ${days === 1 ? "day" : "days"} ${side}`;
}

export interface ErrorExplanation {
  /** A plain sentence an admin can act on. */
  summary: string;
  /** The raw signal shown quietly beside the sentence, or null when there is nothing more to add. */
  detail: string | null;
}

// Our own send-side failures. These share the error_code column with Twilio's
// numeric codes but are word-shaped, so they can never collide (see
// SmsMessage in apps/api). The stored values are lowercase.
const SENTINELS: Record<string, string> = {
  not_contactable:
    "The member was inactive or had opted out when the reminder ran, so nothing was sent.",
  invalid_template:
    "The rota's message template had an unknown placeholder or a stray brace, so the text could not be built.",
  reminder_removed:
    "The reminder was deleted from the rota before this text went out, so nothing was sent.",
  shift_day_over:
    "The text could not be sent before the shift's day was over, so it was dropped rather than sent late.",
  login_link_stale:
    "The personal link could not be sent within 15 minutes of being requested, so it was dropped rather than sent late.",
  stand_in_ended: "The stand-in ended before this welcome text was sent, so nothing was sent.",
  internal_error:
    "Something failed unexpectedly on our side while sending. That is us, not the carrier, so it is worth retrying.",
};

// The Twilio SMS error codes worth translating. Anything not here falls back to a
// neutral label with the code still shown, so an unmapped code degrades to "we
// don't have a plain explanation" rather than a wrong one.
const CARRIER: Record<string, string> = {
  "21610":
    "The recipient has unsubscribed by replying STOP. They must text START before we can message them again.",
  "21211": "The phone number is not a valid destination. Check the number on the member.",
  "21614": "That number cannot receive SMS. It is not a valid mobile number.",
  "21408": "Texting this number's region is not enabled on the Twilio account.",
  "30003": "The handset was unreachable, either switched off or out of coverage.",
  "30004": "The message was blocked, usually because the recipient blocked the sender.",
  "30005": "The number is unknown or no longer active.",
  "30006": "That number is a landline, or its carrier cannot receive texts.",
  "30007": "The carrier flagged the message as spam and filtered it.",
  "30008": "Delivery failed at the carrier for an unspecified reason.",
};

/**
 * Turn an error_code into something an admin can read. Sentinels and known
 * carrier codes get a real sentence; an unknown code gets a neutral one with the
 * code preserved; a failed row with no code at all says exactly that.
 */
export function explainError(code: string | null): ErrorExplanation {
  if (code === null || code === "") {
    return {
      summary: "The carrier reported the message as undelivered but gave no reason code.",
      detail: null,
    };
  }

  const sentinel = SENTINELS[code];
  if (sentinel) return { summary: sentinel, detail: "Send-side error" };

  const carrier = CARRIER[code];
  if (carrier) return { summary: carrier, detail: `Carrier code ${code}` };

  return {
    summary: "The carrier reported an error delivering this message.",
    detail: `Carrier code ${code}`,
  };
}
