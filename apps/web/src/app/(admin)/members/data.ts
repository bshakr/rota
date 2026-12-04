import type { ApiErrorBody } from "@/lib/api/errors";
import type {
  GroupShift,
  Member,
  MemberStandIn,
  Rota,
  StandInStartParams,
} from "@/lib/api/types";
import { formatCalendarDate } from "@/lib/date";

// The view model the members screen renders, and the pure functions that build
// it. Kept free of `server-only`, React and env access so it unit-tests in a
// plain node runner: the page (a Server Component) reads APP_URL and calls
// `toMemberRows`; everything here is a deterministic transform of its arguments.

/** A member as the table renders them — the API shape plus the two things the row needs pre-computed. */
export interface MemberRow {
  id: number;
  name: string;
  phone_e164: string;
  active: boolean;
  /** active AND not opted out — the reminder sweep's own rule, folded server-side. */
  contactable: boolean;
  /** The rotas this member currently sits on, by name. Empty (never undefined) for nobody's rota. */
  rotaNames: string[];
  /** `${APP_URL}/s/<token>` — built server-side so the client never needs APP_URL to copy it. */
  magicLinkUrl: string;
  /** Their open stand-in in either role, or null. */
  standIn: MemberStandIn | null;
  /** Rotas they are responsible for today. A stand-in never takes today's turn. */
  turnsToday: string[];
}

export type MemberStatus = "active" | "opted_out" | "inactive";

/**
 * The one status a member row shows. Removal deactivates (`active: false`), so an
 * inactive member is a removed one; an active member who has texted STOP is
 * `active` but not `contactable` — a silently missed reminder, which is exactly
 * what this screen exists to make visible.
 */
export function memberStatus(member: Pick<Member, "active" | "contactable">): MemberStatus {
  if (!member.active) return "inactive";
  return member.contactable ? "active" : "opted_out";
}

/**
 * Which rotas each member appears in, keyed by member id, in the order the rotas
 * arrive. Only ACTIVE rotas count: a retired rota keeps its roster as history, but
 * "which rotas they appear in" is a question about the live rosters, not the past.
 */
export function rotaNamesByMemberId(rotas: Rota[]): Map<number, string[]> {
  const byMember = new Map<number, string[]>();
  for (const rota of rotas) {
    if (!rota.active) continue;
    for (const position of rota.positions) {
      const names = byMember.get(position.member_id);
      if (names) {
        names.push(rota.name);
      } else {
        byMember.set(position.member_id, [rota.name]);
      }
    }
  }
  return byMember;
}

/** `${appBaseUrl}/s/<token>`, tolerant of a trailing slash on the configured origin. */
export function buildMagicLink(appBaseUrl: string, token: string): string {
  return `${appBaseUrl.replace(/\/+$/, "")}/s/${token}`;
}

/** The line under a member's name while they are in a stand-in, in either role. */
export function standInLabel(standIn: MemberStandIn): string {
  const day = formatCalendarDate(standIn.starts_on);
  if (standIn.role === "stand_in") {
    return `Standing in for ${standIn.absent_member.name} ${standIn.started ? "since" : "from"} ${day}`;
  }
  return standIn.started
    ? `Away · ${standIn.stand_in_member.name} is standing in since ${day}`
    : `${standIn.stand_in_member.name} stands in from ${day}`;
}

/** No chains: someone already away or standing in can't get a stand-in of their own. */
export function canSetUpStandIn(row: MemberRow): boolean {
  return row.active && row.standIn === null;
}

/** Housemates who could stand in for `absentId`, by the same rule. */
export function standInCandidates(rows: MemberRow[], absentId: number): MemberRow[] {
  return rows.filter((row) => row.id !== absentId && canSetUpStandIn(row));
}

/** The start dialog's inputs. `who` is "new" for a new person, or a housemate's id. */
export interface StandInForm {
  who: "new" | number;
  name: string;
  phone: string;
  startsOn: string;
}

export interface StandInFormErrors {
  name?: string;
  phone?: string;
}

/** The POST body, or the inline errors that stop it being sent. */
export function standInRequest(
  form: StandInForm,
): { params: StandInStartParams } | { errors: StandInFormErrors } {
  if (form.who !== "new") {
    return { params: { stand_in_member_id: form.who, starts_on: form.startsOn } };
  }
  const name = form.name.trim();
  const phone = form.phone.trim();
  if (!name || !phone) {
    return {
      errors: {
        ...(name ? {} : { name: "Enter a name." }),
        ...(phone ? {} : { phone: "Enter a phone number." }),
      },
    };
  }
  return { params: { stand_in_member: { name, phone_e164: phone }, starts_on: form.startsOn } };
}

/** Rails sends ActiveModel fragments ("is not a valid phone number"); prefix the field name. */
export function standInFieldErrors(error: ApiErrorBody): StandInFormErrors | null {
  const name = error.fields?.name?.[0];
  const phone = error.fields?.phone_e164?.[0];
  if (!name && !phone) return null;
  return {
    ...(name ? { name: `Name ${name}` } : {}),
    ...(phone ? { phone: `Phone number ${phone}` } : {}),
  };
}

/** Rota names of each member's turns due `today`, keyed on who is responsible. */
export function turnsTodayByMemberId(shifts: GroupShift[], today: string): Map<number, string[]> {
  const byMember = new Map<number, string[]>();
  for (const shift of shifts) {
    if (shift.due_on !== today) continue;
    const id = shift.responsible_member.id;
    byMember.set(id, [...(byMember.get(id) ?? []), shift.rota_name]);
  }
  return byMember;
}

/** Compose the rows the client screen renders from the API lists and the app origin. */
export function toMemberRows(
  members: Member[],
  rotas: Rota[],
  appBaseUrl: string,
  turnsToday: Map<number, string[]> = new Map(),
): MemberRow[] {
  const rotaNames = rotaNamesByMemberId(rotas);
  return members.map((member) => ({
    id: member.id,
    name: member.name,
    phone_e164: member.phone_e164,
    active: member.active,
    contactable: member.contactable,
    rotaNames: rotaNames.get(member.id) ?? [],
    magicLinkUrl: buildMagicLink(appBaseUrl, member.access_token),
    standIn: member.stand_in ?? null,
    turnsToday: turnsToday.get(member.id) ?? [],
  }));
}
