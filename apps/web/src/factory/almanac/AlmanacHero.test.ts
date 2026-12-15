import { describe, expect, it } from "vite-plus/test";

import synthetic from "../fixtures/factory-status.synthetic.json";
import type { FactoryStatus } from "../types";
import { deriveAlmanacConditions, deriveWorkingNow } from "./AlmanacHero";

const status = synthetic as unknown as FactoryStatus;
const completeStatus = {
  ...status,
  omitted: { ...status.omitted, workers: 0 },
};

describe("Almanac hero", () => {
  it("checklist 8: derives working and attention counts only from complete arrays", () => {
    expect(deriveWorkingNow(completeStatus)).toBe(
      completeStatus.workers.filter((worker) => worker.stage === "building").length,
    );
    expect(deriveAlmanacConditions(completeStatus)).toEqual([
      { kind: "crews-live", count: 1 },
      { kind: "capped", count: 1 },
      { kind: "jobs-building", count: 3 },
      { kind: "need-you", count: 2 },
    ]);
  });

  it("checklist 8: hides a count when workers were omitted", () => {
    expect(
      deriveWorkingNow({
        ...status,
        omitted: { ...status.omitted, workers: 1 },
      }),
    ).toBeNull();
  });
});
