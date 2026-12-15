import { describe, expect, it } from "vite-plus/test";

import indexHtml from "../index.html?raw";

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

function runBootScript(options: { startsDark?: boolean }) {
  const classes = new Set<string>(options.startsDark ? ["dark"] : []);
  const meta = {
    content: null as string | null,
    setAttribute: (_: string, v: string) => void (meta.content = v),
  };
  const documentElement = {
    classList: {
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force?: boolean) => {
        if (force ?? !classes.has(name)) classes.add(name);
        else classes.delete(name);
      },
    },
    style: { backgroundColor: "" },
  };
  const fakeDocument = {
    documentElement,
    querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? [meta] : []),
  };
  // A dark system and a stored dark theme must not matter: the boot script reads neither.
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => (key === "t3code:theme" ? "dark" : null),
    },
    matchMedia: () => ({ matches: true }),
  };

  new Function("window", "document", bootScript)(fakeWindow, fakeDocument);

  return {
    isDark: classes.has("dark"),
    backgroundColor: documentElement.style.backgroundColor,
    metaContent: meta.content,
  };
}

describe("boot script", () => {
  it("paints the cream light ground even when the system and the stored theme are dark", () => {
    expect(runBootScript({})).toEqual({
      isDark: false,
      backgroundColor: "#F2EDE3",
      metaContent: "#F2EDE3",
    });
  });

  it("clears a dark class left on the document", () => {
    expect(runBootScript({ startsDark: true }).isDark).toBe(false);
  });

  it("ships no dark surface in the boot styles", () => {
    expect(indexHtml).not.toMatch(/html\.dark/);
    expect(indexHtml).not.toMatch(/#000000/);
  });
});
