import type { MemberShift } from "@/lib/api/types";

// The one pure decision the member page makes about a shift: what is this to ME?
// It lived alongside the old shift card; the card is going and the feed asks the same
// question for every row, so the vocabulary lives here with the function now.

/**
 * What a member's relationship to one shift is.
 *
 *   yours       your turn, nobody covering.
 *   handed-off  you gave this turn away, and can take it back.
 *   covering    you took someone else's turn, so "why am I down for the bins?"
 *               has an answer on the row itself.
 */
export type ShiftState =
  | { kind: "yours" }
  | { kind: "handed-off"; to: string }
  | { kind: "covering"; forName: string }
  | { kind: "standing-in"; forName: string }
  | { kind: "stood-in"; by: string };

/**
 * Which state this member sees for one shift, or `null` when the shift does not
 * concern them at all — which, on a whole-house feed, is most of them. A `null` row
 * is still rendered; it just carries no YOU tag and no action.
 */
export function shiftStateFor(shift: MemberShift, memberId: number): ShiftState | null {
  const iAmAssignee = shift.assigned_member.id === memberId;
  const iAmCovering = shift.covering_member?.id === memberId;

  if (iAmAssignee) {
    if (!shift.covering_member) return { kind: "yours" };
    return shift.stand_in
      ? { kind: "stood-in", by: shift.covering_member.name }
      : { kind: "handed-off", to: shift.covering_member.name };
  }
  if (iAmCovering) {
    const forName = shift.assigned_member.name;
    return shift.stand_in ? { kind: "standing-in", forName } : { kind: "covering", forName };
  }
  return null;
}
