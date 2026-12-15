import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { render } from "../../../../test/render";
import fixture from "../../fixtures/factory-status.synthetic.json";
import { decodeFactoryStatus, type FactoryStatus } from "../../types";
import { ProjectsPanel } from "../ProjectsPanel";

const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);
const STALE_AT = NOW - 11 * 60_000;
const MERGED_AT = "2025-12-14T16:00:00.000Z";

const fixtureStatus = Result.getOrThrowWith(
  decodeFactoryStatus(JSON.stringify(fixture)),
  (paths) => new Error(`Fixture does not fit: ${paths.join(", ")}`),
);

const projectAt = (index: number) => {
  const project = fixtureStatus.projects[index];
  if (project === undefined) throw new Error(`Missing synthetic project ${index}`);
  return project;
};

const status = (workersOk: boolean, projectSourceAt = NOW): FactoryStatus => {
  const almanac = projectAt(0);
  const orchard = projectAt(1);
  const worker = fixtureStatus.workers[0];
  if (worker === undefined) throw new Error("Missing synthetic worker");
  const activeStages = ["building", "in-review", "needs-you", "queued", "done"] as const;
  return {
    ...fixtureStatus,
    sources: {
      ...fixtureStatus.sources,
      workers: workersOk
        ? { ok: true, at: NOW, errorCategory: null }
        : { ok: false, at: NOW, errorCategory: "failed" },
    },
    projects: [
      {
        ...almanac,
        source: { ok: true, at: projectSourceAt, errorCategory: null },
        files: {
          guide: { name: "CLAUDE.md", exists: true },
          board: { name: "BOARD.md", exists: false },
          spec: { name: "SPEC.md", exists: true },
        },
      },
      {
        ...orchard,
        source: { ok: false, at: NOW, errorCategory: "needs-sign-in" },
        files: {
          guide: { name: "CLAUDE.md", exists: false },
          board: { name: "BOARD.md", exists: false },
          spec: { name: "SPEC.md", exists: false },
        },
      },
    ],
    workers: activeStages.map((stage) => ({
      ...worker,
      key: `synthetic-${stage}`,
      stage,
      project: almanac.key,
    })),
  };
};

it("checklist 35: renders source health without false zeros and counts every active job stage", async () => {
  await using screen = await render(<ProjectsPanel status={status(true)} now={NOW} />);
  const almanac = screen.getByRole("article", { name: "Synthetic Almanac" });
  const orchard = screen.getByRole("article", { name: "Synthetic Orchard" });

  await expect.element(almanac.getByText("Health", { exact: true })).toBeVisible();
  await expect.element(almanac.locator(`time[datetime="${MERGED_AT}"]`)).toHaveTextContent(/2025/);
  await expect.element(almanac.getByText("3", { exact: true })).toBeVisible();
  await expect.element(almanac.getByText("Building, in review and needs you")).toBeVisible();
  await expect.element(orchard.getByRole("alert")).toHaveTextContent(/Failed/);
  await expect.element(orchard.getByText("Needs a sign-in", { exact: true })).toBeVisible();
  await expect.element(orchard.getByText("Not collected yet", { exact: true })).toHaveLength(3);

  await screen.rerender(<ProjectsPanel status={status(true, STALE_AT)} now={NOW} />);
  const staleAlmanac = screen.getByRole("article", { name: "Synthetic Almanac" });
  await expect.element(staleAlmanac.getByRole("status")).toHaveTextContent(/Stale reading from/);
  await expect.element(staleAlmanac.getByText("Not collected yet", { exact: true })).toHaveLength(
    2,
  );

  await screen.rerender(<ProjectsPanel status={status(false)} now={NOW} />);
  const unreadAlmanac = screen.getByRole("article", { name: "Synthetic Almanac" });
  const unreadOrchard = screen.getByRole("article", { name: "Synthetic Orchard" });
  await expect.element(unreadAlmanac.getByText("Not collected yet", { exact: true })).toHaveLength(
    1,
  );
  await expect.element(unreadOrchard.getByText("Not collected yet", { exact: true })).toHaveLength(
    4,
  );
});

it("checklist 36: lists each fixed file name with its own state and no unsafe links", async () => {
  await using screen = await render(<ProjectsPanel status={status(true)} now={NOW} />);
  const almanac = screen.getByRole("article", { name: "Synthetic Almanac" });
  const almanacFiles = almanac.getByRole("list", { name: "Files" });

  await expect.element(almanacFiles.getByRole("listitem")).toHaveLength(3);
  await expect.element(almanacFiles).toHaveTextContent(/CLAUDE\.md\s*Present/);
  await expect.element(almanacFiles).toHaveTextContent(/BOARD\.md\s*Not present/);
  await expect.element(almanacFiles).toHaveTextContent(/SPEC\.md\s*Present/);
  await expect.element(screen.getByRole("link")).toHaveLength(0);

  const withoutFileReading = projectAt(0);
  await screen.rerender(
    <ProjectsPanel
      status={{
        ...status(true),
        projects: [
          {
            ...withoutFileReading,
            files: undefined,
          },
        ],
      }}
      now={NOW}
    />,
  );
  const files = screen.getByRole("list", { name: "Files" });
  await expect.element(files.getByText("Not collected yet", { exact: true })).toHaveLength(1);
});
