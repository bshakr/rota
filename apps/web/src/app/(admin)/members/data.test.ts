import { describe, expect, it } from "vitest";

import type { Member, MemberStandIn, Rota, Shift } from "@/lib/api/types";

import {
  buildMagicLink,
  canSetUpStandIn,
  memberStatus,
  rotaNamesByMemberId,
  standInCandidates,
  standInFieldErrors,
  standInLabel,
  standInRequest,
  toMemberRows,
  turnsTodayByMemberId,
  type MemberRow,
} from "./data";

function rota(partial: Partial<Rota> & Pick<Rota, "id" | "name">): Rota {
  return {
    starts_on: "2026-07-01",
    interval_count: 1,
    interval_unit: "week",
    send_hour: 9,
    reminders: [
      { id: 560, days_before: 0, message_template: "It's your turn, {{name}}." },
    ],
    active: true,
    draft: false,
    positions: [],
    ...partial,
  };
}

function member(partial: Partial<Member> & Pick<Member, "id" | "name">): Member {
  return {
    phone_e164: "+447700900123",
    active: true,
    contactable: true,
    sms_opted_out_at: null,
    access_token: "tok-default",
    stand_in: null,
    ...partial,
  };
}

describe("rotaNamesByMemberId", () => {
  it("groups the rotas each member is positioned in, in rota order", () => {
    const rotas = [
      rota({
        id: 1,
        name: "Kitchen",
        positions: [
          { member_id: 10, name: "Alice", position: 0 },
          { member_id: 20, name: "Bob", position: 1 },
        ],
      }),
      rota({
        id: 2,
        name: "Bins",
        positions: [{ member_id: 10, name: "Alice", position: 0 }],
      }),
    ];

    const map = rotaNamesByMemberId(rotas);

    expect(map.get(10)).toEqual(["Kitchen", "Bins"]);
    expect(map.get(20)).toEqual(["Kitchen"]);
    expect(map.get(30)).toBeUndefined();
  });

  it("excludes retired (inactive) rotas: 'appears in' means the live rosters", () => {
    const rotas = [
      rota({ id: 1, name: "Kitchen", positions: [{ member_id: 10, name: "Alice", position: 0 }] }),
      rota({
        id: 2,
        name: "Old bathroom rota",
        active: false,
        positions: [{ member_id: 10, name: "Alice", position: 0 }],
      }),
    ];

    expect(rotaNamesByMemberId(rotas).get(10)).toEqual(["Kitchen"]);
  });
});

describe("buildMagicLink", () => {
  it("joins the app origin and the member's token at /s/", () => {
    expect(buildMagicLink("https://rota.example", "x7Kd2p")).toBe("https://rota.example/s/x7Kd2p");
  });

  it("tolerates a trailing slash on the configured origin", () => {
    expect(buildMagicLink("http://localhost:3001/", "abc")).toBe("http://localhost:3001/s/abc");
  });
});

describe("memberStatus", () => {
  it("is inactive once removed, whatever the contactable flag says", () => {
    expect(memberStatus({ active: false, contactable: false })).toBe("inactive");
  });

  it("is opted_out when active but not contactable", () => {
    expect(memberStatus({ active: true, contactable: false })).toBe("opted_out");
  });

  it("is active when active and contactable", () => {
    expect(memberStatus({ active: true, contactable: true })).toBe("active");
  });
});

describe("toMemberRows", () => {
  it("carries each member plus its rota names and a ready-to-copy magic link", () => {
    const members = [
      member({ id: 10, name: "Alice", access_token: "alice-tok" }),
      member({ id: 30, name: "Zoe", access_token: "zoe-tok" }),
    ];
    const rotas = [
      rota({ id: 1, name: "Kitchen", positions: [{ member_id: 10, name: "Alice", position: 0 }] }),
    ];

    const rows = toMemberRows(members, rotas, "https://rota.example");

    expect(rows[0]).toMatchObject({
      id: 10,
      name: "Alice",
      rotaNames: ["Kitchen"],
      magicLinkUrl: "https://rota.example/s/alice-tok",
    });
    // A member on no rota gets an empty list, never undefined.
    expect(rows[1].rotaNames).toEqual([]);
    expect(rows[1].magicLinkUrl).toBe("https://rota.example/s/zoe-tok");
  });

  it("preserves the API's name ordering of members", () => {
    const rows = toMemberRows(
      [member({ id: 2, name: "Bob" }), member({ id: 1, name: "Alice" })],
      [],
      "https://rota.example",
    );
    expect(rows.map((r) => r.name)).toEqual(["Bob", "Alice"]);
  });
});

function standIn(partial: Partial<MemberStandIn> = {}): MemberStandIn {
  return {
    id: 1,
    starts_on: "2026-12-08",
    ended_on: null,
    started: true,
    created_stand_in_member: true,
    absent_member: { id: 1, name: "Raph" },
    stand_in_member: { id: 2, name: "Sam" },
    role: "absent",
    ...partial,
  };
}

describe("standInLabel", () => {
  it("says the absent member is away once the stand-in has started", () => {
    expect(standInLabel(standIn())).toBe("Away · Sam is standing in since 8 Dec");
  });

  it("says when a stand-in that has not started yet will begin", () => {
    expect(standInLabel(standIn({ started: false }))).toBe("Sam stands in from 8 Dec");
  });

  it("says who the stand-in member is standing in for", () => {
    expect(standInLabel(standIn({ role: "stand_in" }))).toBe("Standing in for Raph since 8 Dec");
    expect(standInLabel(standIn({ role: "stand_in", started: false }))).toBe(
      "Standing in for Raph from 8 Dec",
    );
  });
});

function row(partial: Partial<MemberRow> & Pick<MemberRow, "id" | "name">): MemberRow {
  return {
    phone_e164: "+447700900123",
    active: true,
    contactable: true,
    rotaNames: [],
    magicLinkUrl: "https://rota.example/s/x",
    standIn: null,
    turnsToday: [],
    ...partial,
  };
}

describe("stand-in eligibility", () => {
  const raph = row({ id: 1, name: "Raph" });
  const sam = row({ id: 2, name: "Sam", standIn: standIn({ role: "stand_in" }) });
  const ciara = row({ id: 3, name: "Ciara" });
  const gone = row({ id: 4, name: "Bass", active: false });
  const away = row({ id: 5, name: "Eliza", standIn: standIn() });

  it("offers a stand-in only to an active member who is in no stand-in", () => {
    expect(canSetUpStandIn(raph)).toBe(true);
    expect(canSetUpStandIn(sam)).toBe(false);
    expect(canSetUpStandIn(away)).toBe(false);
    expect(canSetUpStandIn(gone)).toBe(false);
  });

  it("lists active housemates in no stand-in, other than the absent member", () => {
    expect(standInCandidates([raph, sam, ciara, gone, away], raph.id).map((r) => r.name)).toEqual([
      "Ciara",
    ]);
  });
});

function adminShift(partial: Partial<Shift> & Pick<Shift, "id" | "due_on">): Shift {
  const assigned = partial.assigned_member ?? { id: 1, name: "Raph" };
  return {
    rota_id: 1,
    covered: false,
    assigned_member: assigned,
    covering_member: null,
    responsible_member: partial.covering_member ?? assigned,
    stand_in: false,
    ...partial,
  };
}

describe("turnsTodayByMemberId", () => {
  it("names today's turns by whoever is responsible for them", () => {
    const shifts = [
      { ...adminShift({ id: 1, due_on: "2026-12-04" }), rota_name: "Bins" },
      { ...adminShift({ id: 2, due_on: "2026-12-05" }), rota_name: "Kitchen" },
      {
        ...adminShift({
          id: 3,
          due_on: "2026-12-04",
          assigned_member: { id: 3, name: "Ciara" },
          covering_member: { id: 1, name: "Raph" },
          covered: true,
        }),
        rota_name: "Bathroom",
      },
    ];
    expect(turnsTodayByMemberId(shifts, "2026-12-04").get(1)).toEqual(["Bins", "Bathroom"]);
    expect(turnsTodayByMemberId(shifts, "2026-12-04").get(3)).toBeUndefined();
  });
});

describe("toMemberRows with stand-ins", () => {
  it("carries the stand-in and today's turns onto the row", () => {
    const raph = member({ id: 1, name: "Raph", stand_in: standIn() });
    const [r] = toMemberRows([raph], [], "https://rota.example", new Map([[1, ["Bins"]]]));
    expect(r.standIn?.role).toBe("absent");
    expect(r.turnsToday).toEqual(["Bins"]);
  });
});

describe("standInRequest", () => {
  const base = { name: "", phone: "", startsOn: "2026-12-05" };

  it("names an existing housemate by id", () => {
    expect(standInRequest({ ...base, who: 3 })).toEqual({
      params: { stand_in_member_id: 3, starts_on: "2026-12-05" },
    });
  });

  it("sends a new person's trimmed name and phone", () => {
    expect(standInRequest({ who: "new", name: " Sam ", phone: " 07400 123999 ", startsOn: "2026-12-05" })).toEqual({
      params: { stand_in_member: { name: "Sam", phone_e164: "07400 123999" }, starts_on: "2026-12-05" },
    });
  });

  it("asks for a missing name and phone before sending anything", () => {
    expect(standInRequest({ ...base, who: "new" })).toEqual({
      errors: { name: "Enter a name.", phone: "Enter a phone number." },
    });
  });
});

describe("standInFieldErrors", () => {
  it("puts Rails' field fragments back on the inputs as sentences", () => {
    expect(
      standInFieldErrors({ error: "validation_failed", fields: { phone_e164: ["is not a valid phone number"] } }),
    ).toEqual({ phone: "Phone number is not a valid phone number" });
  });

  it("returns null when no field is named", () => {
    expect(standInFieldErrors({ error: "already_away", message: "This housemate already has a stand-in." })).toBeNull();
  });
});
