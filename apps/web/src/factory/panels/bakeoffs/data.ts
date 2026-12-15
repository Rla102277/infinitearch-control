import type { FactoryStatus } from "../../types";

/** One bake-off row of `status.bakeOffs`. */
export type Bakeoff = NonNullable<FactoryStatus["bakeOffs"]>[number];

/** The widths a blind sheet side is captured at. The contract names them w1440, w768, w390. */
export const SHOT_WIDTHS = [1440, 768, 390] as const;

/** The side labels of a pair, matching the pick values "a" and "b". */
export const SIDE_LABELS = ["A", "B"] as const;
