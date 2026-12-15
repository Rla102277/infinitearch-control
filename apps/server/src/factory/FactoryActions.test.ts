// oxlint-disable effecttsgo/node-builtin-import -- puts a real program in a temp home folder.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type FactoryActionError, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import {
  buildStatus,
  MAX_STATUS_BYTES,
  type Program,
  runIn,
} from "../../../../factory/workflows/lib/factory-status.ts";
import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import * as FactoryActions from "./FactoryActions.ts";

const ok = <A>(value: A) => ({ ok: true as const, value });
// The workflow's own writer makes the document, so the keys here are the keys it gives.
const built = buildStatus({
  now: 1,
  mac: "Synthetic Mac",
  projects: ok([
    { key: "synthetic-almanac", name: "Almanac", repo: "example-org/synthetic-almanac" },
    { key: "synthetic-orchard", name: "Orchard", repo: "example-org/synthetic-orchard" },
  ]),
  threads: ok([]),
  appProjects: ok([]),
  worktrees: ok([]),
  runs: ok([]),
  crews: { source: { ok: true, at: 1, errorCategory: null }, from: "probe", rows: [] },
  pullRequests: new Map(),
});
const STATUS = {
  ...built,
  needsYou: [
    { key: "decision-1", kind: "decision", choices: ["Provider A", "Provider B"] },
    { key: "top-up-1", kind: "top-up", choices: ["Done"] },
  ],
};
const PROBE = JSON.stringify([
  { id: "synthetic", crew: "Synthetic crew", status: "live", detail: "answered" },
]);

type Programs = FactoryActions.FactoryPrograms["Service"]["run"];
const withActions = <A, E>(
  use: (
    calls: Array<readonly [string, ReadonlyArray<string>]>,
  ) => Effect.Effect<A, E, FactoryActions.FactoryActions | SqlClient.SqlClient>,
  programs?: Programs,
) => {
  const calls: Array<readonly [string, ReadonlyArray<string>]> = [];
  const answer: Programs = () => Effect.succeed({ ok: true, stdout: PROBE });
  const layerDatabase = NodeSqliteClient.layer({ filename: ":memory:" });
  const layerPrograms = Layer.succeed(FactoryActions.FactoryPrograms, {
    run: (program, args) => {
      calls.push([program, args]);
      return (programs ?? answer)(program, args);
    },
  });
  return put("factory.status", STATUS).pipe(
    Effect.andThen(use(calls)),
    Effect.provide(
      FactoryActions.layerWithPrograms.pipe(
        Layer.provide(layerPrograms),
        Layer.provide(Layer.effectDiscard(WorkflowsMigration)),
        Layer.provideMerge(layerDatabase),
      ),
    ),
  );
};
const put = (key: string, value: unknown) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT OR REPLACE INTO workflow_store (key, value_json, updated_at)
      VALUES (${key}, ${JSON.stringify(value)}, '2026-12-15T12:00:00.000Z')
    `,
  );
const stored = (key: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ value_json: string }>`
      SELECT value_json FROM workflow_store WHERE key = ${key}
    `;
    return rows[0] === undefined ? undefined : JSON.parse(rows[0].value_json);
  });
const reasonOf = <A, R>(effect: Effect.Effect<A, FactoryActionError, R>) =>
  Effect.map(Effect.flip(effect), ({ reason }) => reason);

it.effect("checklist 3: remembers each project's Foreman thread and lets it be cleared", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const thread = {
        environmentId: EnvironmentId.make("synthetic-environment"),
        threadId: ThreadId.make("synthetic-thread"),
      };
      assert.deepEqual(yield* actions.foremanThreads(), {});
      yield* actions.saveForemanThread({ project: "synthetic-almanac", thread });
      yield* actions.saveForemanThread({
        project: "synthetic-orchard",
        thread: { ...thread, threadId: ThreadId.make("synthetic-other") },
      });
      yield* actions.saveForemanThread({
        project: "synthetic-almanac",
        thread: { ...thread, threadId: ThreadId.make("synthetic-second") },
      });
      assert.deepEqual(yield* actions.foremanThreads(), {
        "synthetic-almanac": { ...thread, threadId: ThreadId.make("synthetic-second") },
        "synthetic-orchard": { ...thread, threadId: ThreadId.make("synthetic-other") },
      });
      yield* actions.saveForemanThread({ project: "synthetic-almanac", thread: null });
      assert.deepEqual(yield* stored("factory.foremanThreads"), {
        "synthetic-orchard": { ...thread, threadId: ThreadId.make("synthetic-other") },
      });
    }),
  ),
);

it.effect("checklist 3: drops a bad stored pick on read and keeps the others", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const good = {
        environmentId: EnvironmentId.make("synthetic-environment"),
        threadId: ThreadId.make("synthetic-thread"),
      };
      yield* put("factory.foremanThreads", {
        "synthetic-almanac": good,
        "synthetic-orchard": { environmentId: " ", threadId: "synthetic-thread" },
        "synthetic-other": { environmentId: "synthetic-environment", threadId: "bad\0id" },
        "synthetic-third": "not a pick",
      });
      assert.deepEqual(yield* actions.foremanThreads(), { "synthetic-almanac": good });
      yield* actions.saveForemanThread({
        project: "synthetic-orchard",
        thread: {
          environmentId: EnvironmentId.make("synthetic-environment"),
          threadId: ThreadId.make("synthetic-second"),
        },
      });
      assert.deepEqual(yield* stored("factory.foremanThreads"), {
        "synthetic-almanac": good,
        "synthetic-orchard": { ...good, threadId: "synthetic-second" },
      });
    }),
  ),
);

it.effect("checklist 3: saves no Foreman thread for a project outside the current status", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const thread = {
        environmentId: EnvironmentId.make("synthetic-environment"),
        threadId: ThreadId.make("synthetic-thread"),
      };
      assert.equal(
        yield* reasonOf(actions.saveForemanThread({ project: "unknown", thread })),
        "not-current",
      );
      assert.isUndefined(yield* stored("factory.foremanThreads"));
    }),
  ),
);

it.effect(
  "checklist 13: a check runs the probe without arguments and dates the crews it read",
  () =>
    withActions((calls) =>
      Effect.gen(function* () {
        const actions = yield* FactoryActions.FactoryActions;
        yield* TestClock.setTime(5_000_000);
        yield* actions.checkNow();
        assert.deepEqual(calls, [["probe", []]]);
        const status = yield* stored("factory.status");
        assert.deepEqual(status.crews, [
          {
            id: "synthetic",
            name: "Synthetic crew",
            state: "live",
            detail: "answered",
            checkedAt: 5_000_000,
            resetsAt: null,
          },
        ]);
        assert.equal(status.sources.crews.at, 5_000_000);
        assert.deepEqual(status.needsYou, STATUS.needsYou);
        assert.equal(yield* stored("factory.probe.at"), 5_000_000);

        yield* TestClock.adjust("59 seconds");
        assert.equal(yield* reasonOf(actions.checkNow()), "too-soon");
        yield* TestClock.adjust("1 second");
        yield* actions.checkNow();
        assert.equal(calls.length, 2);
      }),
    ),
);

it.effect("checklist 13: a check that outlasts a minute is not joined by a second one", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const answer = yield* Deferred.make<void>();
    yield* withActions(
      (calls) =>
        Effect.gen(function* () {
          const actions = yield* FactoryActions.FactoryActions;
          const first = yield* Effect.forkChild(actions.checkNow());
          yield* Deferred.await(started);
          yield* TestClock.adjust("70 seconds");
          assert.equal(yield* reasonOf(actions.checkNow()), "too-soon");
          yield* Deferred.succeed(answer, undefined);
          yield* Fiber.join(first);
          assert.equal(calls.length, 1);
        }),
      () =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(answer)),
          Effect.as({ ok: true as const, stdout: PROBE }),
        ),
    );
  }),
);

it.effect("checklist 13: crews that would push the status past its limit go to the workflow", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const full = { ...STATUS, filler: "" };
      full.filler = "x".repeat(MAX_STATUS_BYTES - JSON.stringify(full).length);
      yield* put("factory.status", full);
      yield* put("factory.probe.at", 1);
      yield* actions.checkNow();
      assert.deepEqual(yield* stored("factory.status"), JSON.parse(JSON.stringify(full)));
      assert.equal(yield* stored("factory.probe.at"), undefined);
    }),
  ),
);

it.effect("checklist 29: keeps an answer only to an open choice, newest 200 at most", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const old = Object.fromEntries(
        Array.from({ length: 200 }, (_, at) => [`old-${at}`, { answer: "a", answeredAt: at }]),
      );
      yield* put("factory.answers", old);
      yield* TestClock.setTime(1_000);
      for (const [id, answer] of [
        ["unknown", "Provider A"],
        ["decision-1", "Provider C"],
        ["top-up-1", "Done"],
      ] as const) {
        assert.equal(yield* reasonOf(actions.answerNeed({ id, answer })), "not-current");
      }
      assert.deepEqual(yield* stored("factory.answers"), old);

      yield* actions.answerNeed({ id: "decision-1", answer: "Provider B" });
      const answers = yield* stored("factory.answers");
      assert.deepEqual(answers["decision-1"], { answer: "Provider B", answeredAt: 1_000 });
      assert.equal(Object.keys(answers).length, 200);
      assert.isUndefined(answers["old-0"]);
    }),
  ),
);

it.effect("checklist 34: saves one spec for each known project", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      yield* TestClock.setTime(1_000);
      yield* actions.saveSpec({ project: "synthetic-almanac", text: "First" });
      yield* actions.saveSpec({ project: "synthetic-orchard", text: "Other" });
      yield* actions.saveSpec({ project: "synthetic-almanac", text: "Second" });
      assert.equal(
        yield* reasonOf(actions.saveSpec({ project: "unknown", text: "Third" })),
        "not-current",
      );
      assert.deepEqual(yield* stored("factory.specs"), {
        "synthetic-almanac": { text: "Second", savedAt: 1_000 },
        "synthetic-orchard": { text: "Other", savedAt: 1_000 },
      });
    }),
  ),
);

it.effect("tells the page nothing of a storage failure but that it failed", () =>
  withActions(() =>
    Effect.gen(function* () {
      const actions = yield* FactoryActions.FactoryActions;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE workflow_store`;
      const error = yield* Effect.flip(
        actions.saveSpec({ project: "synthetic-almanac", text: "Text" }),
      );
      assert.equal(JSON.stringify(error), '{"_tag":"FactoryActionError","reason":"failed"}');
    }),
  ),
);

it.live("starts programs without a shell and keeps what they print on failure to itself", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-factory-actions-" });
    const program = NodePath.join(home, "Code/infinitearch-agent-kit/bin/factory-probe");
    const write = (script: string) =>
      Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.dirname(program), { recursive: true });
        await NodeFSP.writeFile(program, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      });
    const run = runIn(home, "synthetic");

    yield* write(`printf '%s' "$1"`);
    const text = "--text=$(id); `id` $HOME && exit 1";
    assert.deepEqual(yield* Effect.promise(() => run("probe", [text])), { ok: true, stdout: text });

    yield* write(`echo "key sk-synthetic in ${home}"; echo "${home}" >&2; exit 1`);
    yield* withActions(
      () =>
        Effect.gen(function* () {
          const actions = yield* FactoryActions.FactoryActions;
          const error = yield* Effect.flip(actions.checkNow());
          assert.equal(JSON.stringify(error), '{"_tag":"FactoryActionError","reason":"failed"}');
        }),
      (name, args) => Effect.promise(() => run(name as Program, args)),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
