// oxlint-disable effecttsgo/node-builtin-import -- the checklist and source guardrails require filesystem reads in this test.
// oxlint-disable t3code/no-test-timeout-or-unreasoned-skip -- spec coverage placeholders are required before the Wave 2 UI exists.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const factoryRoot = NodePath.resolve(import.meta.dirname, "..");
const repositoryRoot = NodePath.resolve(import.meta.dirname, "../../../../../");
const checklistPath = NodePath.resolve(repositoryRoot, "factory/FACTORY-SPEC.md");

describe("A. Foreman control", () => {
  it.todo("1. Foreman choice persists");
  it.todo("2. Foreman reply and state");
  it.todo("3. Message or steer Foreman");
  it.todo("4. Open Foreman chat");
});

describe("B. Jobs", () => {
  it.todo("5. Jobs across projects and states");
  it.todo("6. Job details");
  it.todo("7. Job status table");
  it.todo("8. Project filter and working count");
  it.todo("9. Failed or stalled workers");
});

describe("C. Crews and capacity", () => {
  it.todo("10. Crew capacity states");
  it.todo("11. Usage and limits");
  it.todo("12. Probe dates");
  it.todo("13. Check probe and last-checked time");
  it.todo("14. Off-team tools and reasons");
});

describe("D. The team", () => {
  it.todo("15. Team org chart");
  it.todo("16. Seat assignment and status");
  it.todo("17. Nested teammates and subagents");
});

describe("E. Routing you can see", () => {
  it.todo("18. Routing rationale");
  it.todo("19. Fix and rescue chain");
});

describe("F. Reviews and gates", () => {
  it.todo("20. Builder and reviewer families");
  it.todo("21. PR gates");
  it.todo("22. Reviewer load");
});

describe("G. PRs, merges and the queue", () => {
  it.todo("23. Open PRs by project");
  it.todo("24. Merges and PRs by wave");
  it.todo("25. Integrator merge queue");
  it.todo("26. Migration status");
  it.todo("27. CI and local checks");
});

describe("H. Needs you", () => {
  it.todo("28. Needs-you inbox items");
  it.todo("29. Answer choices or follow links");
  it.todo("30. Inbox counts on sidebar and phone");
});

describe("I. Bake-offs", () => {
  it.todo("31. Bake-off overview");
  it.todo("32. Blind sheet and sealed key");
});

describe("J. Spec chat", () => {
  it.todo("33. Spec chat and house format");
  it.todo("34. Save specs and send to Foreman");
});

describe("K. Projects", () => {
  it.todo("35. Project health");
  it.todo("36. Project links");
});

describe("L. Three Macs", () => {
  it.todo("37. Mac status snapshots");
  it.todo("38. Per-Mac parity");
  it.todo("39. No controls for other Macs");
});

describe("checklist coverage", () => {
  it("keeps spec and todo checklist numbers 1 through 39 present once and in order", () => {
    const spec = NodeFS.readFileSync(checklistPath, "utf8");
    const numbers = [...spec.matchAll(/^\s*(\d+)\.\s+/gm)].map((match) => Number(match[1]));
    const testSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "checklist.test.ts"),
      "utf8",
    );
    const todoNumbers = [...testSource.matchAll(/\bit\.todo\("(\d+)\.\s+/g)].map((match) =>
      Number(match[1]),
    );

    expect(numbers).toEqual(Array.from({ length: 39 }, (_, index) => index + 1));
    expect(todoNumbers).toEqual(numbers);
  });
});

describe("guardrails", () => {
  const allFactoryPaths = () => NodeFS.globSync("**/*", { cwd: factoryRoot });
  const sourceFiles = () =>
    allFactoryPaths()
      .filter((path) =>
        [
          ".css",
          ".html",
          ".js",
          ".jsx",
          ".json",
          ".md",
          ".sass",
          ".scss",
          ".svg",
          ".svelte",
          ".ts",
          ".tsx",
          ".txt",
          ".vue",
          ".xml",
          ".yaml",
          ".yml",
        ].includes(NodePath.extname(path)),
      )
      .filter((path) => NodeFS.statSync(NodePath.resolve(factoryRoot, path)).isFile())
      .map((path) => ({
        path,
        content: NodeFS.readFileSync(NodePath.resolve(factoryRoot, path), "utf8"),
      }));

  it("contains no em dash", () => {
    const emDash = String.fromCodePoint(0x2014);
    expect(sourceFiles().filter(({ content }) => content.includes(emDash))).toEqual([]);
  });

  it("has no legacy brand in visible copy", () => {
    const legacyBrand = ["T", "3"].join("");
    const visibleCopyPattern = new RegExp(
      String.raw`(?:(?:["'\x60])[^"'\x60]*|>[^<]*)${legacyBrand}`,
    );

    expect(sourceFiles().filter(({ content }) => visibleCopyPattern.test(content))).toEqual([]);
  });

  it("has no dark-theme tokens", () => {
    const darkWord = ["da", "rk"].join("");
    const darkTokenPattern = new RegExp(
      String.raw`(?:\b${darkWord}:|\btheme-${darkWord}\b|[.#]${darkWord}\b|\[data-theme=["']${darkWord}["']\]|--(?:background|surface|foreground)-${darkWord}|["'\x60]${darkWord}["'\x60])`,
      "i",
    );

    expect(sourceFiles().filter(({ content }) => darkTokenPattern.test(content))).toEqual([]);
  });

  it("has no gradients", () => {
    const gradientFunction = ["gradient", String.raw`\s*\(`].join("");
    const gradientPattern = new RegExp(
      String.raw`\b(?:linear|radial|conic)-${gradientFunction}`,
      "i",
    );

    expect(sourceFiles().filter(({ content }) => gradientPattern.test(content))).toEqual([]);
  });

  it("has no emoji", () => {
    const emojiPattern = /\p{Extended_Pictographic}/u;
    expect(sourceFiles().filter(({ content }) => emojiPattern.test(content))).toEqual([]);
  });

  it("contains no committed snapshot data files", () => {
    const snapshotPrefix = ["factory", "-snapshot"].join("");
    const snapshots = allFactoryPaths().filter((path) => {
      const absolutePath = NodePath.resolve(factoryRoot, path);
      return (
        NodePath.basename(path).startsWith(snapshotPrefix) && NodeFS.statSync(absolutePath).isFile()
      );
    });

    expect(snapshots).toEqual([]);
  });
});
