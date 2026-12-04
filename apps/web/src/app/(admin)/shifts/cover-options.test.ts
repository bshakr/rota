import { describe, expect, it } from "vitest";

import type { Member, MemberStandIn, Shift } from "@/lib/api/types";

import { coverMembers, coverOptions, coverPhrase, coverToast } from "./cover-options";

const raph = { id: 1, name: "Raph" };
const sam = { id: 2, name: "Sam" };
const ciara = { id: 3, name: "Ciara" };

function shift(partial: Partial<Shift> = {}): Shift {
  const covering = partial.covering_member ?? null;
  return {
    id: 10,
    rota_id: 1,
    due_on: "2026-12-10",
    covered: covering !== null,
    assigned_member: ciara,
    covering_member: covering,
    responsible_member: covering ?? ciara,
    stand_in: false,
    ...partial,
  };
}

describe("coverMembers", () => {
  it("keeps active members and carries the day an away member's stand-in starts", () => {
    const standIn = { starts_on: "2026-12-08", role: "absent" } as MemberStandIn;
    const members = [
      { id: 1, name: "Raph", active: true, stand_in: standIn },
      { id: 2, name: "Sam", active: true, stand_in: { ...standIn, role: "stand_in" } },
      { id: 4, name: "Gone", active: false, stand_in: null },
    ] as Member[];
    expect(coverMembers(members)).toEqual([
      { id: 1, name: "Raph", away_from: "2026-12-08" },
      { id: 2, name: "Sam", away_from: null },
    ]);
  });
});

describe("coverOptions", () => {
  const members = [
    { ...raph, away_from: "2026-12-08" },
    { ...sam, away_from: null },
    { ...ciara, away_from: null },
  ];

  it("leaves out the assignee and anyone absent for the turn", () => {
    expect(coverOptions(shift(), members).map((m) => m.name)).toEqual(["Sam"]);
  });

  it("offers an away member for a turn before their stand-in starts", () => {
    expect(coverOptions(shift({ due_on: "2026-12-07" }), members).map((m) => m.name)).toEqual([
      "Raph",
      "Sam",
    ]);
  });

  it("keeps the current cover visible even when they are away", () => {
    const covered = shift({ covering_member: raph });
    expect(coverOptions(covered, members).map((m) => m.name)).toEqual(["Raph", "Sam"]);
  });
});

describe("coverPhrase", () => {
  it("words a stand-in differently from a one-off cover", () => {
    expect(coverPhrase(shift({ covering_member: sam }))).toBe("covering Ciara");
    expect(coverPhrase(shift({ covering_member: sam, stand_in: true }))).toBe(
      "standing in for Ciara",
    );
  });
});

describe("coverToast", () => {
  it("says a cleared stand-in turn stays with the stand-in", () => {
    const stamped = shift({ assigned_member: raph, covering_member: sam, stand_in: true });
    expect(coverToast(stamped, true)).toBe("Sam is standing in for Raph, so the turn stays with Sam.");
  });

  it("confirms a new cover or a cleared one", () => {
    expect(coverToast(shift({ covering_member: sam }), false)).toBe("Sam is now covering.");
    expect(coverToast(shift(), true)).toBe("Cover cleared.");
  });
});
