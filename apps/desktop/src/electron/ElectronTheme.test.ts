import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

const { nativeTheme } = vi.hoisted(() => ({
  nativeTheme: {
    themeSource: "system" as "system" | "light" | "dark",
    on: () => undefined,
    removeListener: () => undefined,
  },
}));

vi.mock("electron", () => ({ nativeTheme }));

import * as ElectronTheme from "./ElectronTheme.ts";

describe("ElectronTheme", () => {
  it.effect("forces the light appearance at startup", () =>
    Effect.gen(function* () {
      nativeTheme.themeSource = "dark";
      const theme = yield* ElectronTheme.make;

      assert.equal(nativeTheme.themeSource, "light");
      assert.isFalse(yield* theme.shouldUseDarkColors);
    }),
  );

  it.effect("keeps the light appearance whatever theme is requested", () =>
    Effect.gen(function* () {
      const theme = yield* ElectronTheme.make;

      for (const requested of ["dark", "system", "light"] as const) {
        yield* theme.setSource(requested);
        assert.equal(nativeTheme.themeSource, "light");
        assert.isFalse(yield* theme.shouldUseDarkColors);
      }
    }),
  );
});
