import { describe, expect, it } from "vite-plus/test";

import {
  buildStatus,
  type StatusInput,
} from "../../../../../../factory/workflows/lib/factory-status";

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const read = <A>(value: A) => ({ ok: true as const, value });

const inputWith = (
  from: StatusInput["crews"]["from"],
  row: Record<string, unknown>,
): StatusInput => ({
  now: NOW,
  mac: "Synthetic Mac",
  projects: read([]),
  agents: read([]),
  workers: read([]),
  worktrees: read([]),
  runs: read([]),
  crews: {
    source: { ok: true, at: NOW, errorCategory: null },
    from,
    rows: [row],
  },
  pullRequests: new Map(),
});

describe("crew usage contract", () => {
  it("checklist 11: keeps optional usage and limits from a probe row", () => {
    const status = buildStatus(
      inputWith("probe", {
        id: "claude",
        crew: "Claude Max",
        status: "live",
        detail: "answered",
        usage: "Synthetic session: 42% used",
        limits: "Synthetic weekly limit: 58% left",
      }),
    );

    expect(status.crews[0]).toMatchObject({
      usage: "Synthetic session: 42% used",
      limits: "Synthetic weekly limit: 58% left",
    });
  });

  it("checklist 11: keeps optional usage and limits in the last reading and leaves absence absent", () => {
    const retained = buildStatus(
      inputWith("document", {
        id: "claude",
        name: "Claude Max",
        state: "live",
        detail: "answered",
        checkedAt: NOW,
        resetsAt: null,
        usage: "Synthetic session: 42% used",
        limits: "Synthetic weekly limit: 58% left",
      }),
    );
    const uncollected = buildStatus(
      inputWith("probe", {
        id: "grok",
        crew: "Grok Build",
        status: "live",
        detail: "answered",
      }),
    );

    expect(retained.crews[0]).toMatchObject({
      usage: "Synthetic session: 42% used",
      limits: "Synthetic weekly limit: 58% left",
    });
    expect(uncollected.crews[0]).not.toHaveProperty("usage");
    expect(uncollected.crews[0]).not.toHaveProperty("limits");
  });
});
