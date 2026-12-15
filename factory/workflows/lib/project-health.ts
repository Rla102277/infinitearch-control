// Plain Node code: the workflow must be able to install this beside factory-status.ts.
// oxlint-disable effecttsgo/node-builtin-import -- workflow helpers run outside the repo, with Node alone.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { FactoryProject } from "./factory-status.ts";

export const MAX_KNOWN_FINDINGS_BYTES = 64 * 1024;
export const PROJECT_NAMES = /^[a-z0-9][a-z0-9-]{0,39}$/i;

export type ProjectFiles = {
  readonly guide: { readonly name: "CLAUDE.md"; readonly exists: boolean };
  readonly board: { readonly name: "BOARD.md"; readonly exists: boolean };
  readonly spec: { readonly name: "SPEC.md"; readonly exists: boolean };
};

export type ProjectHealth = {
  readonly knownFindings: number | undefined;
  readonly files: ProjectFiles;
};

const regularFileExists = async (path: string): Promise<boolean> => {
  try {
    const stat = await NodeFSP.lstat(path);
    return stat.isFile();
  } catch {
    return false;
  }
};

export const projectRoot = (home: string, project: FactoryProject): string => {
  const leaf = project.root ?? project.repo.split("/")[1] ?? project.key;
  if (!PROJECT_NAMES.test(leaf)) return NodePath.join(home, "Code", project.key);
  return NodePath.join(home, "Code", leaf);
};

export const countKnownFindingsForTest = (text: string): number =>
  text.split(/\r?\n/).filter((line) => line.startsWith("- ") || /^\d+\.\s/.test(line)).length;

export const readKnownFindingsCount = async (
  home: string,
  project: FactoryProject,
): Promise<number | undefined> => {
  const path = NodePath.join(projectRoot(home, project), "factory", "KNOWN-FINDINGS.md");
  try {
    const stat = await NodeFSP.lstat(path);
    if (!stat.isFile()) return undefined;
    const handle = await NodeFSP.open(path, "r");
    try {
      const buffer = Buffer.alloc(MAX_KNOWN_FINDINGS_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return countKnownFindingsForTest(buffer.subarray(0, bytesRead).toString("utf8"));
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
};

export const readProjectHealth = async (
  home: string,
  project: FactoryProject,
): Promise<ProjectHealth> => {
  const root = projectRoot(home, project);
  const [knownFindings, guideExists, boardExists, specExists] = await Promise.all([
    readKnownFindingsCount(home, project),
    regularFileExists(NodePath.join(root, "CLAUDE.md")),
    regularFileExists(NodePath.join(root, "BOARD.md")),
    regularFileExists(NodePath.join(root, "SPEC.md")),
  ]);
  return {
    knownFindings,
    files: {
      guide: { name: "CLAUDE.md", exists: guideExists },
      board: { name: "BOARD.md", exists: boardExists },
      spec: { name: "SPEC.md", exists: specExists },
    },
  };
};
