import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as FactoryRoster from "../../../factory/FactoryRoster.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { FactoryToolkit } from "./tools.ts";

const handlers = {
  t3_factory_roster_read: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const roster = yield* FactoryRoster.FactoryRoster;
      const seats = yield* roster.read().pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: error.message,
            }),
        ),
      );
      return { seats };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof FactoryToolkit.tools>;

export const layer = McpToolAccess.toLayer(FactoryToolkit, handlers);
