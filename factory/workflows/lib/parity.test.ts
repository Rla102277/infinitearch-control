import { describe, expect, it } from "vite-plus/test";

import {
  collectParity,
  compareParity,
  parseInstallVersion,
  parseKitCommit,
  parseOrcaVersion,
  type ParitySnapshot,
} from "./parity.ts";

const local = (extra: Partial<ParitySnapshot> = {}): ParitySnapshot => ({
  label: "Synthetic Local",
  snapshotAt: 1_800_000_000_000,
  kitCommit: "a1b2c3d",
  installDone: true,
  installVersion: "1.2.3",
  crewsSignedIn: ["synthetic-claude", "synthetic-grok"],
  orcaVersion: "2.0.0",
  errorCategories: {
    kitCommit: null,
    installDone: null,
    installVersion: null,
    crewsSignedIn: null,
    orcaVersion: null,
  },
  ...extra,
});

describe("parity parsers", () => {
  it("keeps only a short hexadecimal kit revision", () => {
    expect(parseKitCommit("a1b2c3d\n")).toBe("a1b2c3d");
    expect(parseKitCommit("not a revision")).toBeNull();
  });

  it("keeps only a strict version from Orca output or the app plist", () => {
    expect(parseOrcaVersion("orca 2.4.1\n")).toBe("2.4.1");
    expect(parseOrcaVersion("2.4.1\n")).toBe("2.4.1");
    expect(parseOrcaVersion("factory-studio.local 2.4.1")).toBeNull();
    expect(parseOrcaVersion("Orca CLI version 2.4.1 built on factory.local")).toBeNull();
    expect(parseInstallVersion("<key>CFBundleShortVersionString</key><string>1.8.0</string>")).toBe(
      "1.8.0",
    );
    expect(
      parseInstallVersion(
        "<key>CFBundleShortVersionString</key><string>1.8.0 built on factory.local</string>",
      ),
    ).toBeNull();
    expect(
      parseInstallVersion(
        "<key>CFBundleShortVersionString</key><string>factory-studio.local 1.8.0</string>",
      ),
    ).toBeNull();
    expect(parseInstallVersion("<plist></plist>")).toBeNull();
  });
});

describe("collectParity", () => {
  it("caps signed-in crews at twenty and ignores rows with no crew name", async () => {
    const snapshot = await collectParity({
      label: "Synthetic Mac",
      now: 1_800_000_000_000,
      home: "/synthetic/home",
      run: async () => ({ ok: false, errorCategory: "failed" }),
      crews: {
        ok: true,
        errorCategory: null,
        rows: [
          ...Array.from({ length: 30 }, (_, index) => ({
            crew: `Synthetic Crew ${index}`,
            status: "live",
          })),
          { id: "synthetic-id-only", status: "live" },
        ],
      },
    });

    expect(snapshot.crewsSignedIn).toHaveLength(20);
    expect(snapshot.crewsSignedIn?.[0]).toBe("Synthetic Crew 0");
    expect(snapshot.crewsSignedIn?.[19]).toBe("Synthetic Crew 19");
    expect(snapshot.crewsSignedIn).not.toContain("synthetic-id-only");
  });

  it("isolates failed command sources and counts capped crews as signed in", async () => {
    let gitArgs: ReadonlyArray<string> = [];
    const snapshot = await collectParity({
      label: "Synthetic Mac",
      now: 1_800_000_000_000,
      home: "/synthetic/home",
      run: async (program, args) => {
        if (program === "git") gitArgs = args;
        return program === "git"
          ? { ok: false, errorCategory: "not-installed" }
          : { ok: false, errorCategory: "failed" };
      },
      crews: {
        ok: true,
        errorCategory: null,
        rows: [
          { id: "synthetic-live", crew: "Synthetic Live", status: "live" },
          { id: "synthetic-capped", crew: "Synthetic Capped", status: "capped" },
          { id: "synthetic-sign-in", crew: "Synthetic Sign-in", status: "signin" },
        ],
      },
    });

    expect(snapshot.kitCommit).toBeNull();
    expect(snapshot.orcaVersion).toBeNull();
    expect(snapshot.errorCategories.kitCommit).toBe("not-installed");
    expect(snapshot.errorCategories.orcaVersion).toBe("failed");
    expect(snapshot.crewsSignedIn).toEqual(["Synthetic Live", "Synthetic Capped"]);
    expect(gitArgs).toEqual([
      "-c",
      "core.fsmonitor=false",
      "--no-optional-locks",
      "-C",
      "/synthetic/home/Code/infinitearch-agent-kit",
      "rev-parse",
      "--short",
      "HEAD",
    ]);
  });
});

describe("compareParity", () => {
  it("reports known differences while leaving unknown values out", () => {
    const differences = compareParity(local(), [
      local({
        label: "Synthetic Air",
        kitCommit: "b2c3d4e",
        installDone: false,
        installVersion: null,
        crewsSignedIn: ["synthetic-claude"],
        orcaVersion: "2.1.0",
      }),
      local({
        label: "Synthetic Studio",
        kitCommit: null,
        installDone: null,
        crewsSignedIn: null,
        orcaVersion: null,
      }),
    ]);

    expect(differences).toEqual([
      {
        kind: "kit-commit",
        values: [
          { mac: "Synthetic Local", value: "a1b2c3d" },
          { mac: "Synthetic Air", value: "b2c3d4e" },
        ],
      },
      { kind: "install-missing", macs: ["Synthetic Air"] },
      {
        kind: "crew-sign-in",
        crew: "synthetic-grok",
        signedIn: ["Synthetic Local"],
        notSignedIn: ["Synthetic Air"],
      },
      {
        kind: "orca-version",
        values: [
          { mac: "Synthetic Local", value: "2.0.0" },
          { mac: "Synthetic Air", value: "2.1.0" },
        ],
      },
    ]);
  });
});
