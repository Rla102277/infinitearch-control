import { FactoryRoster as FactoryRosterSchema, OrchestratorMcpFailure } from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";
import * as Schema from "effect/Schema";

import * as FactoryRoster from "../../../factory/FactoryRoster.ts";

const FactoryRosterReadTool = Tool.make("t3_factory_roster_read", {
  description:
    "Read this server's saved Factory team roster. Use it as the source for seat names, roles, providers, and models when routing work. This tool is read-only.",
  success: Schema.Struct({ seats: FactoryRosterSchema }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [FactoryRoster.FactoryRoster],
})
  .annotate(Tool.Title, "Read the Factory roster")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const FactoryToolkit = Toolkit.make(FactoryRosterReadTool);
