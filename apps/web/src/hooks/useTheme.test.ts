import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function stubDarkEnvironment() {
  const classes = new Set<string>(["dark"]);
  const setTheme = vi.fn(async () => undefined);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) =>
        ({
          "t3code:theme": "dark",
          "t3code:theme-appearance-mode": "dark",
          "t3code:theme-follow-system": "false",
        })[key] ?? null,
      setItem: () => undefined,
      removeItem: () => undefined,
    },
    matchMedia: () => ({ matches: true, addEventListener: () => undefined }),
    desktopBridge: {
      setTheme,
      getRelayTelemetryEnabled: () => false,
      getAppBranding: () => ({
        baseName: "Infinite Arch Factory",
        stageLabel: "Beta",
        displayName: "Infinite Arch Factory",
      }),
    },
  });
  vi.stubGlobal("document", {
    documentElement: {
      dataset: {},
      style: { setProperty: () => undefined, removeProperty: () => undefined },
      classList: {
        toggle: (name: string, force: boolean) =>
          void (force ? classes.add(name) : classes.delete(name)),
        remove: (name: string) => void classes.delete(name),
        add: (name: string) => void classes.add(name),
      },
    },
    body: { style: {} },
    head: { append: () => undefined },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute: () => undefined }),
  });
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: () => "",
    backgroundColor: "rgb(242, 237, 227)",
  }));
  return { classes, setTheme };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("light-only theme store", () => {
  it("renders light whatever is stored or the system prefers, and keeps the desktop shell light", async () => {
    const { classes, setTheme } = stubDarkEnvironment();
    const { getThemeSnapshot, getRenderedAppearance } = await import("./useTheme");

    expect(getThemeSnapshot()).toMatchObject({
      resolvedTheme: "light",
      appearanceMode: "light",
      systemDark: false,
      themeHalves: null,
    });
    expect(getRenderedAppearance()).toBe("light");
    expect(classes.has("dark")).toBe(false);
    expect(setTheme).toHaveBeenCalledWith("light");
  });

  it("ignores attempts to choose a dark theme or appearance", async () => {
    stubDarkEnvironment();
    const { getThemeSnapshot, setAppearanceMode, setTheme, setThemeHalf } =
      await import("./useTheme").then((module) => ({ ...module, setThemeHalf: undefined }));
    void setThemeHalf;

    setTheme("dark");
    setAppearanceMode("dark");
    setAppearanceMode("system");

    expect(getThemeSnapshot().resolvedTheme).toBe("light");
  });
});
