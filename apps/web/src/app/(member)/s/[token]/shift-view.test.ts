import { describe, expect, it } from "vitest";

import type { MemberRef, MemberShift } from "@/lib/api/types";

import type { ShiftState } from "./shift-view";
import { shiftStateFor } from "./shift-view";

// The member is always id 1 ("me") in these fixtures; everyone else is a housemate.
const ME = 1;

function ref(id: number, name: string): MemberRef {
  return { id, name };
}

function shift(partial: Partial<MemberShift> = {}): MemberShift {
  const assigned = partial.assigned_member ?? ref(ME, "Alice");
  const covering = partial.covering_member ?? null;
  return {
    id: 100,
    rota_id: 1,
    rota_name: "Kitchen",
    due_on: "2026-07-20",
    covered: covering !== null,
    assigned_member: assigned,
    covering_member: covering,
    responsible_member: covering ?? assigned,
    can_assign_cover: false,
    can_cancel_cover: false,
    stand_in: false,
    ...partial,
  };
}

describe("shiftStateFor", () => {
  it("is 'yours' when I'm the assignee and no one is covering", () => {
    // Typed against ShiftState from THIS module: the vocabulary lives with the function
    // now, not in the shift card, so the feed can name a shift's state without importing
    // a component. The annotation is the assertion — it fails to compile if it moves back.
    const state: ShiftState | null = shiftStateFor(shift({ assigned_member: ref(ME, "Alice") }), ME);
    expect(state).toEqual({ kind: "yours" });
  });

  it("is 'handed-off' when I'm the assignee and someone else is covering", () => {
    const state = shiftStateFor(
      shift({ assigned_member: ref(ME, "Alice"), covering_member: ref(2, "Bob") }),
      ME,
    );
    expect(state).toEqual({ kind: "handed-off", to: "Bob" });
  });

  it("is 'covering' when I took someone else's shift", () => {
    const state = shiftStateFor(
      shift({ assigned_member: ref(2, "Bob"), covering_member: ref(ME, "Alice") }),
      ME,
    );
    expect(state).toEqual({ kind: "covering", forName: "Bob" });
  });

  it("is null when the shift no longer involves me — e.g. I handed on a shift I was covering", () => {
    // Assigned to Bob, now covered by Cara. Alice (me) is neither.
    const state = shiftStateFor(
      shift({ assigned_member: ref(2, "Bob"), covering_member: ref(3, "Cara") }),
      ME,
    );
    expect(state).toBeNull();
  });
});


describe("stamped turns", () => {
  const raph = { id: 2, name: "Raph" };
  const sam = { id: 3, name: "Sam" };
  const stamped: MemberShift = {
    id: 9,
    rota_id: 1,
    rota_name: "Bins",
    due_on: "2026-12-08",
    covered: true,
    assigned_member: raph,
    covering_member: sam,
    responsible_member: sam,
    can_assign_cover: true,
    can_cancel_cover: false,
    stand_in: true,
  };

  it("reads as standing in for the stand-in member", () => {
    expect(shiftStateFor(stamped, sam.id)).toEqual({ kind: "standing-in", forName: "Raph" });
  });

  it("reads as stood in for, not handed off, for the absent member", () => {
    expect(shiftStateFor(stamped, raph.id)).toEqual({ kind: "stood-in", by: "Sam" });
  });
});
