import type { Member, MemberRef, Shift } from "@/lib/api/types";

/** Someone the admin could put on a turn, with the first day a stand-in covers them (or null). */
export interface CoverMember extends MemberRef {
  away_from: string | null;
}

/** Active members, the only ones the API accepts as a cover. */
export function coverMembers(members: Member[]): CoverMember[] {
  return members
    .filter((member) => member.active)
    .map((member) => ({
      id: member.id,
      name: member.name,
      away_from: member.stand_in?.role === "absent" ? member.stand_in.starts_on : null,
    }));
}

/**
 * Who the admin can hand a turn to: not its assignee, and not anyone absent for it (the API
 * answers `member_away`). The current cover stays listed so the select can show it.
 */
export function coverOptions(shift: Shift, members: CoverMember[]): MemberRef[] {
  const options: MemberRef[] = members
    .filter((member) => member.id !== shift.assigned_member.id)
    .filter((member) => member.away_from === null || shift.due_on < member.away_from)
    .map(({ id, name }) => ({ id, name }));
  const cover = shift.covering_member;
  if (cover && !options.some((member) => member.id === cover.id)) {
    return [cover, ...options];
  }
  return options;
}

/** "covering Raph" for a one-off cover, "standing in for Raph" for a stand-in. */
export function coverPhrase(shift: Pick<Shift, "stand_in" | "assigned_member">): string {
  return `${shift.stand_in ? "standing in for" : "covering"} ${shift.assigned_member.name}`;
}

/** Clearing a future stand-in turn's cover hands it back to the stand-in, so say that. */
export function coverToast(shift: Shift, cleared: boolean): string {
  const cover = shift.covering_member?.name;
  if (cleared && shift.stand_in && cover) {
    return `${cover} is ${coverPhrase(shift)}, so the turn stays with ${cover}.`;
  }
  return shift.covered ? `${cover} is now covering.` : "Cover cleared.";
}
