import type { Metadata } from "next";

import { getGroup, listGroupShifts, listMembers, listRotas } from "@/lib/api/admin";
import { groupToday } from "@/lib/group-dates";

import { toMemberRows, turnsTodayByMemberId } from "./data";
import { MembersScreen } from "./members-screen";

export const metadata: Metadata = { title: "Members" };

// APP_URL is the public origin a member's magic link points at. It is read here,
// on the server, and never re-exported into the client bundle (see next.config.ts)
// — so the full link is built server-side and handed down ready to copy, and the
// browser never needs the app origin to render the screen.
function appBaseUrl(): string {
  const url = process.env.APP_URL;
  if (!url) {
    throw new Error(
      "APP_URL is not set, so the members screen can't build magic links. Set it in the repo-root .env (see .env.example).",
    );
  }
  return url;
}

export default async function MembersPage() {
  // One round trip: members carry the person (and any stand-in), rotas carry which
  // rosters each person sits on, and today's shifts say whose turn today stays theirs. A thrown ApiError falls through to error.tsx;
  // a 401 re-auths inside the admin client before it ever gets here.
  const [members, rotas, { group }, { shifts }] = await Promise.all([
    listMembers(),
    listRotas(),
    getGroup(),
    listGroupShifts(),
  ]);
  const today = groupToday(new Date(), group.timezone);
  const rows = toMemberRows(
    members.members,
    rotas.rotas,
    appBaseUrl(),
    turnsTodayByMemberId(shifts, today),
  );

  return <MembersScreen members={rows} today={today} />;
}
