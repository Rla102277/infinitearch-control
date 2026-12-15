import { describe, expect, it } from "vite-plus/test";

import {
  isFactoryReadingStale,
  readFactoryStatusText,
  resolveFactoryStatusReading,
  STALE_AFTER_MS,
} from "./state";

describe("readFactoryStatusText", () => {
  it("maps no stored row to empty", () => {
    expect(readFactoryStatusText(null)).toEqual({ state: "empty" });
  });

  it("maps malformed raw JSON text to unreadable", () => {
    const status = {
      schemaVersion: 1,
      capturedAt: 1,
      mac: { label: "Synthetic" },
    };
    const reading = readFactoryStatusText(JSON.stringify(status));
    expect(reading.state).toBe("unreadable");
  });

  it("maps an RPC failure to failed instead of empty", () => {
    expect(
      resolveFactoryStatusReading({
        data: null,
        error: "database locked",
        isSuccess: false,
      }),
    ).toEqual({ state: "failed" });
  });

  it("maps a disconnected environment to waiting", () => {
    expect(
      resolveFactoryStatusReading({
        data: null,
        error: null,
        isSuccess: false,
      }),
    ).toEqual({ state: "waiting" });
  });

  it("treats a ready reading past the freshness limit as stale", () => {
    const capturedAt = 1_765_800_000_000;
    expect(isFactoryReadingStale(capturedAt, capturedAt + STALE_AFTER_MS)).toBe(false);
    expect(isFactoryReadingStale(capturedAt, capturedAt + STALE_AFTER_MS + 1)).toBe(true);
  });
});
