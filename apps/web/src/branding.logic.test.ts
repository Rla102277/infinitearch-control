import { describe, expect, it } from "vite-plus/test";

import {
  formatAppDisplayName,
  resolveServerBackedAppDisplayName,
  resolveWebAppStageLabel,
} from "./branding.logic";

const NAME = "Infinite Arch Factory";

describe("app display name", () => {
  it("shows the plain name for the shipped stage", () => {
    for (const stageLabel of ["Beta", "beta", "Latest", " latest "]) {
      expect(formatAppDisplayName({ baseName: NAME, stageLabel })).toBe(NAME);
    }
  });

  it("keeps a suffix for development and nightly builds", () => {
    expect(formatAppDisplayName({ baseName: NAME, stageLabel: "Dev" })).toBe(`${NAME} (Dev)`);
    expect(formatAppDisplayName({ baseName: NAME, stageLabel: "Nightly" })).toBe(
      `${NAME} (Nightly)`,
    );
  });

  it("names a production web build without a stage", () => {
    const stageLabel = resolveWebAppStageLabel({ hostedAppChannel: null, development: false });
    expect(formatAppDisplayName({ baseName: NAME, stageLabel })).toBe(NAME);
  });

  it("falls back to the plain name on a stable server", () => {
    expect(
      resolveServerBackedAppDisplayName({
        baseName: NAME,
        fallbackDisplayName: NAME,
        fallbackStageLabel: "Beta",
        primaryServerVersion: "0.1.0",
      }),
    ).toBe(NAME);
  });
});
