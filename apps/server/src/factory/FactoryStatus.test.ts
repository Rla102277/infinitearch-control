import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import * as FactoryStatus from "./FactoryStatus.ts";

const withStatus = <A, E>(
  use: Effect.Effect<A, E, FactoryStatus.FactoryStatus | SqlClient.SqlClient>,
  migrate: boolean,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-factory-status-" });
    const database = NodeSqliteClient.layer({
      filename: path.join(directory, "state.sqlite"),
    });
    const migrations = migrate
      ? Layer.effectDiscard(WorkflowsMigration).pipe(Layer.provide(database))
      : Layer.empty;
    const statusLayer = FactoryStatus.layer.pipe(
      Layer.provideMerge(Layer.merge(database, migrations)),
    );
    return yield* Effect.provide(use, statusLayer);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped);

it.effect("returns the stored factory status JSON text", () =>
  withStatus(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO workflow_store (key, value_json, updated_at)
        VALUES ('factory.status', '{"schemaVersion":1}', '2026-12-15T12:00:00.000Z')
      `;
      const status = yield* FactoryStatus.FactoryStatus;
      assert.equal(yield* status.read(), '{"schemaVersion":1}');
    }),
    true,
  ),
);

it.effect("returns null when the factory status row is missing", () =>
  withStatus(
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      assert.equal(yield* status.read(), null);
    }),
    true,
  ),
);

it.effect("returns null instead of a defect when the workflow store table is missing", () =>
  withStatus(
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      const exit = yield* Effect.exit(status.read());
      assert.isTrue(Exit.isSuccess(exit));
      if (Exit.isSuccess(exit)) assert.equal(exit.value, null);
    }),
    false,
  ),
);
