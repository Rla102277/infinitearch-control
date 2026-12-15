import { describe, expect, it } from "vite-plus/test";

import { ciFromStatusCheckRollup, deriveMergeQueue, parseLatestGateComment } from "./pr-gates.ts";

describe("factory PR gates", () => {
  it("uses the latest exact convention comment and normalizes unknown values", () => {
    const gates = parseLatestGateComment([
      {
        createdAt: "2026-12-15T12:00:00Z",
        body: "factory-gates: builder=claude reviewer=claude verdict=PASS security=PASS design=PASS qa=PASS spine=yes",
      },
      {
        createdAt: "2026-12-15T13:00:00Z",
        body: [
          "free text is ignored",
          "factory-gates: builder=unknown reviewer=opencode verdict=MAYBE security=NA design=NA qa=NA spine=maybe",
        ].join("\n"),
      },
    ]);
    expect(gates).toEqual({
      builder: null,
      reviewer: "opencode",
      verdict: "pending",
      security: "not-needed",
      design: "not-needed",
      qa: "not-needed",
      spine: false,
      sameFamily: null,
    });
  });

  it("normalizes antigravity Claude as the Claude family", () => {
    const gates = parseLatestGateComment([
      {
        body: "factory-gates: builder=antigravity-claude reviewer=claude verdict=PASS security=NA design=PASS qa=PASS spine=no",
      },
    ]);
    expect(gates?.sameFamily).toBe(true);
  });

  it("does not store free text and derives CI from rollups", () => {
    expect(parseLatestGateComment([{ body: "builder=claude reviewer=grok" }])).toBeNull();
    expect(ciFromStatusCheckRollup(null)).toBe("none");
    expect(ciFromStatusCheckRollup({ contexts: [{ conclusion: "SUCCESS" }] })).toBe("passing");
    expect(ciFromStatusCheckRollup({ contexts: [{ conclusion: "FAILURE" }] })).toBe("failing");
    expect(ciFromStatusCheckRollup({ contexts: [{ status: "IN_PROGRESS" }] })).toBe("pending");
  });

  it("puts passing gates first, oldest first, and stops on failures", () => {
    const queue = deriveMergeQueue([
      {
        project: "synthetic-almanac",
        number: 2,
        createdAt: 20,
        ci: "none",
      },
      {
        project: "synthetic-almanac",
        number: 1,
        createdAt: 10,
        ci: "passing",
        gates: { verdict: "pass", security: "pass", design: "pass", qa: "pass" },
      },
    ]);
    expect(queue.entries).toEqual([
      { project: "synthetic-almanac", number: 1 },
      { project: "synthetic-almanac", number: 2 },
    ]);
    expect(queue.state).toBe("moving");
  });
});
