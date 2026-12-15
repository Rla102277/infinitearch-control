import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { collectOtherMacs } from "../../../../../../factory/workflows/lib/macs-wire";
import type { Run } from "../../../../../../factory/workflows/lib/factory-status";
import { decodeFactoryStatus, type FactoryStatus } from "../../types";
import fixture from "../../fixtures/factory-status.synthetic.json";
import { MacsPanel } from "../MacsPanel";

const NOW = 1_765_814_100_000;
const base = (extra: Record<string, unknown> = {}): FactoryStatus => {
  const decoded = decodeFactoryStatus(JSON.stringify({ ...fixture, ...extra }));
  if (decoded._tag !== "Success" && !("success" in decoded)) throw new Error("fixture");
  return (decoded as unknown as { success: FactoryStatus }).success;
};
const html = (status: FactoryStatus, now = NOW) =>
  renderToStaticMarkup(<MacsPanel status={status} now={now} />);

describe("checklist 37: the other Macs, read only, with snapshot age", () => {
  it("shows both other Macs with their snapshot age and a stale state", () => {
    const out = html(base());
    expect(out).toContain("synthetic-studio");
    expect(out).toContain("synthetic-air");
    expect(out).toContain("<time");
    expect(out.match(/Stale/g)).toHaveLength(1);
  });

  it("says Not collected yet when nothing was read, and shows the failure when GitHub failed", () => {
    const empty = base({ otherMacs: undefined, otherMacsSource: undefined });
    expect(html(empty)).toContain("Not collected yet");
    const failed = base({
      otherMacs: [],
      otherMacsSource: { ok: false, at: NOW, errorCategory: "needs-sign-in" },
    });
    expect(html(failed)).toContain("needs a sign-in");
  });

  it("reads GitHub at most every five minutes and never throws", async () => {
    const calls: Array<string> = [];
    const run: Run = async (_program, args) => {
      calls.push(args.join(" "));
      return { ok: false, errorCategory: "failed" } as never;
    };
    const previous = {
      schemaVersion: 1,
      otherMacs: [],
      otherMacsSource: { ok: true, at: NOW - 60_000, errorCategory: null },
    };
    const kept = await collectOtherMacs({ run, self: "me", now: NOW, previous });
    expect(calls).toHaveLength(0);
    expect(kept.otherMacsSource?.at).toBe(NOW - 60_000);
    const later = await collectOtherMacs({ run, self: "me", now: NOW + 600_000, previous });
    expect(calls.length).toBeGreaterThan(0);
    expect(later.otherMacsSource?.ok).toBe(false);
    const throwing: Run = () => {
      throw new Error("boom");
    };
    const after = await collectOtherMacs({ run: throwing, self: "me", now: NOW, previous: {} });
    expect(after.otherMacsSource?.ok).toBe(false);
  });
});

describe("checklist 38: parity per Mac with differences flagged", () => {
  it("shows the four facts and flags what differs", () => {
    const out = html(base());
    for (const word of ["Kit commit", "Install", "Crews signed in", "Orca version"]) {
      expect(out).toContain(word);
    }
    expect(out).toContain("Differs from");
    expect(out).toContain("0000000");
    expect(out).toContain("1111111");
  });

  it("flags nothing when the Macs agree", () => {
    const [a] = base().otherMacs ?? [];
    const out = html(base({ otherMacs: [a, { ...a, label: "synthetic-pro" }] }));
    expect(out).not.toContain("Differs from");
  });
});

describe("checklist 39: never a control for another Mac", () => {
  it("renders no button, link or form", () => {
    const out = html(base());
    expect(out).not.toMatch(/<(button|a|form|input|select)\b/);
  });
});
