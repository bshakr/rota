import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MemberScheduleResponse } from "@/lib/api/types";

vi.mock("@/lib/api/member", () => ({
  getMemberSchedule: vi.fn(),
  assignCover: vi.fn(),
  cancelCover: vi.fn(),
}));

vi.mock("./member-feed", () => ({ MemberFeed: () => null }));

const { getMemberSchedule } = await import("@/lib/api/member");
const { default: MemberSchedulePage } = await import("./page");

const TOKEN = "TOKEN-dashlink-0001";

function response(dashboardLink: boolean): MemberScheduleResponse {
  return {
    today: "2026-07-18",
    timezone: "Europe/London",
    member: { id: 1, name: "Alice Smith" },
    members: [
      { id: 1, name: "Alice Smith", contactable: true, away_from: null },
    ],
    rotas: [],
    shifts: [],
    events: [],
    dashboard_link: dashboardLink,
    away: null,
  };
}

async function render(dashboardLink: boolean): Promise<string> {
  vi.mocked(getMemberSchedule).mockResolvedValue(response(dashboardLink));
  const tree = await MemberSchedulePage({
    params: Promise.resolve({ token: TOKEN }),
  });

  return renderToStaticMarkup(tree);
}

describe("the house dashboard link on the member page", () => {
  it("renders a plain link to /dashboard when the housemate helps run the house", async () => {
    const html = await render(true);

    expect(html).toContain("You help run this house.");
    expect(html).toMatch(
      /<a href="\/dashboard"[^>]*>Open the house dashboard<\/a>/,
    );
    // The page's own address is the member's credential, so the click must not carry it.
    expect(html).toMatch(
      /<a href="\/dashboard"[^>]*referrerpolicy="no-referrer"/i,
    );
    expect(html).not.toContain(TOKEN);
  });

  it("renders nothing extra for an ordinary housemate", async () => {
    const html = await render(false);

    expect(html).not.toContain("You help run this house.");
    expect(html).not.toContain('href="/dashboard"');
  });
});
