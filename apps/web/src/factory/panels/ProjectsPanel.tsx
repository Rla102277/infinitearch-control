import { T } from "gt-react";

import { Section } from "../almanac/Section";
import type { PanelProps } from "./types";

const lastMerge = (project: PanelProps["status"]["projects"][number]) =>
  project.pullRequests
    .filter((pull) => pull.state === "merged" && pull.mergedAt !== null)
    .map((pull) => pull.mergedAt as number)
    .toSorted((a, b) => b - a)[0];

export function ProjectsPanel({ status }: PanelProps) {
  return (
    <Section id="projects" label={<T>Projects</T>}>
      {status.projects.length === 0 ? (
        <p className="mt-3 text-sm text-arch-forest/75">
          <T>Not collected yet</T>
        </p>
      ) : (
        <div className="mt-3 divide-y divide-arch-forest/20">
          {status.projects.map((project) => {
            const openPrs = project.pullRequests.filter((pull) => pull.state === "open").length;
            const running = status.workers.filter(
              (worker) => worker.project === project.key && worker.stage === "building",
            ).length;
            const mergedAt = lastMerge(project);
            const files = [project.files?.guide, project.files?.board, project.files?.spec].flatMap(
              (file) => (file?.exists ? [file] : []),
            );

            return (
              <article key={project.key} className="py-4">
                <h3 className="font-arch-display text-xl font-semibold text-arch-forest">
                  {project.name}
                </h3>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="arch-label text-xs text-arch-gold">
                      <T>Last merge</T>
                    </dt>
                    <dd className="mt-1 tabular-nums">
                      {mergedAt === undefined ? (
                        <T>Not collected yet</T>
                      ) : (
                        new Date(mergedAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="arch-label text-xs text-arch-gold">
                      <T>Open PRs</T>
                    </dt>
                    <dd className="mt-1 tabular-nums">{openPrs}</dd>
                  </div>
                  <div>
                    <dt className="arch-label text-xs text-arch-gold">
                      <T>Jobs running</T>
                    </dt>
                    <dd className="mt-1 tabular-nums">{running}</dd>
                  </div>
                  <div>
                    <dt className="arch-label text-xs text-arch-gold">
                      <T>Known findings</T>
                    </dt>
                    <dd className="mt-1 tabular-nums">
                      {project.knownFindings ?? <T>Not collected yet</T>}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-sm text-arch-forest/75">
                  {files.length === 0 ? (
                    <T>Not collected yet</T>
                  ) : (
                    files.map((file, index) => (
                      <span key={file.name}>
                        {index > 0 ? " / " : null}
                        {file.name}
                      </span>
                    ))
                  )}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </Section>
  );
}
