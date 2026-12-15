import { expect, it } from "vite-plus/test";

import type { FactoryRosterSeat } from "@t3tools/contracts";

import { seatFor } from "./seatFor";

const roster: ReadonlyArray<FactoryRosterSeat> = [
  { id: "one", name: "Foreman", role: "Foreman", provider: "claude", model: "Sonnet" },
  { id: "two", name: "Reviewer A", role: "Reviewer", provider: "", model: "" },
  { id: "three", name: "Reviewer B", role: "Reviewer", provider: "", model: "" },
];

it("returns all saved seats for the requested role and preserves roster order", () => {
  expect(seatFor("Reviewer", roster)).toEqual([roster[1], roster[2]]);
  expect(seatFor("Foreman", roster)).toEqual([roster[0]]);
  expect(seatFor("QA", roster)).toEqual([]);
});
