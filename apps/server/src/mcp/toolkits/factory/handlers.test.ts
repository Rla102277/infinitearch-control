import { assert, it } from "@effect/vitest";
import { EnvironmentId, type FactoryRosterSeat } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as FactoryRoster from "../../../factory/FactoryRoster.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as FactoryHandlers from "./handlers.ts";
import { FactoryToolkit } from "./tools.ts";

const roster: ReadonlyArray<FactoryRosterSeat> = [
  {
    id: "seat-cto",
    name: "CTO",
    role: "CTO",
    provider: "claudeAgent",
    model: "claude-opus-5-5",
  },
];

it("advertises an empty object input schema for the read tool", () => {
  assert.deepEqual(advertisedJsonSchema(FactoryToolkit.tools.t3_factory_roster_read), {
    type: "object",
    additionalProperties: false,
  });
});

it.effect("lets a read-only MCP session read seats and exposes no roster writes", () => {
  let mutations = 0;
  const service = FactoryRoster.FactoryRoster.of({
    read: () => Effect.succeed(roster),
    add: () =>
      Effect.sync(() => {
        mutations++;
        return roster;
      }),
    remove: () =>
      Effect.sync(() => {
        mutations++;
        return roster;
      }),
  });
  const readOnlyScope: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("factory-roster-mcp-test"),
    requestNamespace: "factory-roster-mcp-read-only-test",
    thread: undefined,
    client: {
      sessionId: "factory-roster-read-only-session",
      label: "read-only test",
      access: "read-only",
    },
    capabilities: new Set(),
    issuedAt: 1,
  };

  return Effect.gen(function* () {
    const toolkit = yield* FactoryToolkit;
    const result = yield* toolkit
      .handle("t3_factory_roster_read", {})
      .pipe(Stream.unwrap, Stream.runCollect);

    assert.deepEqual(result.at(-1)?.result, { seats: roster });
    assert.deepEqual(Object.keys(FactoryToolkit.tools), ["t3_factory_roster_read"]);
    assert.equal(mutations, 0);
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, readOnlyScope),
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(FactoryHandlers.layer).pipe(
        Layer.provideMerge(Layer.succeed(FactoryRoster.FactoryRoster, service)),
      ),
    ),
  );
});
