import { describe, expect, it } from "vitest";

import {
  explainError,
  isKnownSmsKind,
  kindDisplay,
  reminderTiming,
  shiftlessDisplay,
  statusDisplay,
} from "./sms-display";

describe("statusDisplay", () => {
  it("maps each carrier status to a label and a Badge tone", () => {
    expect(statusDisplay("delivered")).toEqual({ label: "Delivered", tone: "success" });
    expect(statusDisplay("sent")).toEqual({ label: "Sent", tone: "info" });
    expect(statusDisplay("pending")).toEqual({ label: "Queued", tone: "info" });
    expect(statusDisplay("sending")).toEqual({ label: "Sending", tone: "warning" });
    expect(statusDisplay("failed")).toEqual({ label: "Failed", tone: "destructive" });
  });

  it("falls back to the raw value on a status it does not know", () => {
    // SmsStatus is a bare string on purpose — a new carrier state must still render.
    expect(statusDisplay("undelivered")).toEqual({ label: "undelivered", tone: "secondary" });
  });
});

describe("shiftlessDisplay", () => {
  it("names a stand-in welcome as itself, not as a personal link", () => {
    expect(shiftlessDisplay("stand_in_welcome")).toEqual({
      title: "Stand-in welcome",
      subtitle: "Stand-in set up",
    });
    expect(shiftlessDisplay("member_login")).toEqual({ title: "Personal link", subtitle: null });
  });
});

describe("kindDisplay", () => {
  it("names all message kinds in human words", () => {
    expect(kindDisplay("reminder")).toBe("Reminder");
    expect(kindDisplay("cover_notice")).toBe("Cover notice");
    expect(kindDisplay("member_login")).toBe("Personal link");
    expect(kindDisplay("stand_in_welcome")).toBe("Stand-in welcome");
  });
});

describe("reminderTiming", () => {
  it("reads an offset as when the text was meant to land", () => {
    expect(reminderTiming(0)).toBe("on the day");
    expect(reminderTiming(1)).toBe("1 day before");
    expect(reminderTiming(3)).toBe("3 days before");
  });

  it("reads a negative offset as a text after the shift", () => {
    expect(reminderTiming(-1)).toBe("1 day after");
    expect(reminderTiming(-2)).toBe("2 days after");
  });

  it("is null for a cover notice, which carries no offset", () => {
    expect(reminderTiming(null)).toBeNull();
  });
});

describe("explainError", () => {
  it("translates the send-side sentinels into plain sentences", () => {
    expect(explainError("not_contactable").summary).toMatch(/inactive|opted out/i);
    expect(explainError("not_contactable").detail).toBe("Send-side error");
    expect(explainError("invalid_template").summary).toMatch(/template/i);
    expect(explainError("internal_error").summary).toMatch(/our side|unexpected/i);
  });

  it("explains a text cancelled because its reminder was deleted", () => {
    expect(explainError("reminder_removed")).toEqual({
      summary: "The reminder was deleted from the rota before this text went out, so nothing was sent.",
      detail: "Send-side error",
    });
  });

  it("explains a reminder dropped because the shift's day ended before it could be sent", () => {
    expect(explainError("shift_day_over")).toEqual({
      summary:
        "The text could not be sent before the shift's day was over, so it was dropped rather than sent late.",
      detail: "Send-side error",
    });
  });

  it("explains a stand-in welcome the app cancelled because the stand-in ended first", () => {
    expect(explainError("stand_in_ended")).toEqual({
      summary: "The stand-in ended before this welcome text was sent, so nothing was sent.",
      detail: "Send-side error",
    });
  });

  it("explains a personal link dropped because it could not be sent while it was still fresh", () => {
    expect(explainError("login_link_stale")).toEqual({
      summary:
        "The personal link could not be sent within 15 minutes of being requested, so it was dropped rather than sent late.",
      detail: "Send-side error",
    });
  });

  it("translates the common Twilio codes, keeping the raw code as the quiet detail", () => {
    const stop = explainError("21610");
    expect(stop.summary).toMatch(/unsubscribed|STOP/i);
    expect(stop.detail).toBe("Carrier code 21610");

    expect(explainError("30006").summary).toMatch(/landline|carrier/i);
  });

  it("shows an unknown code with a neutral label rather than pretending to know it", () => {
    const unknown = explainError("99999");
    expect(unknown.summary).toMatch(/carrier reported an error/i);
    expect(unknown.detail).toBe("Carrier code 99999");
  });

  it("handles a failed row that carries no code at all", () => {
    const none = explainError(null);
    expect(none.summary).toMatch(/undelivered|no reason/i);
    expect(none.detail).toBeNull();
  });
});

describe("the stand-in welcome kind", () => {
  it("can be filtered by", () => {
    expect(isKnownSmsKind("stand_in_welcome")).toBe(true);
  });
});
