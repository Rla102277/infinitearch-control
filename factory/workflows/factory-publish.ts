// Publishes this Mac's status to the private `factory-status` branch. Install with
// `factory/workflows/README.md`. One way only: it never reads another Mac's file as an order.
import * as NodeOS from "node:os";

import { runIn } from "./lib/factory-status.ts";
import { publishSnapshot, readMacLabel } from "./lib/publish.ts";

const { workflow, step, skip, store, every, Tick } = T3;

const status = store.entry("factory.status", Schema.Json);
const publishedAt = store.entry("factory.publish.at", Schema.Number);

// Nothing here may fail the step: a failed step pauses the run, and paused runs pile up.
const publish = Effect.gen(function* () {
  const home = yield* Effect.sync(() => NodeOS.homedir());
  const { username } = yield* Effect.sync(() => NodeOS.userInfo());
  const stored = Option.getOrUndefined(yield* Effect.orElseSucceed(status.get, Option.none));
  const last = Option.getOrElse(
    yield* Effect.orElseSucceed(publishedAt.get, Option.none<number>),
    () => 0,
  );
  const label = yield* Effect.promise(() => readMacLabel(home));
  if (label === undefined) return { published: false };
  const result = yield* Effect.promise((signal) =>
    publishSnapshot({ run: runIn(home, username, signal), label, stored, lastPublishedAt: last }),
  );
  if (!result.published) return { published: false };
  const capturedAt = (stored as { readonly capturedAt: number }).capturedAt;
  yield* publishedAt.set(capturedAt);
  return { published: true };
}).pipe(Effect.catchCause(() => Effect.succeed({ published: false })));

export default workflow(
  "factory-publish",
  { version: 1, payload: Tick, triggers: [every("5 minutes")] },
  Effect.fn(function* () {
    const { published } = yield* step(
      "publish",
      { returns: Schema.Struct({ published: Schema.Boolean }) },
      publish,
    );
    return yield* skip(published ? "status published" : "nothing to publish");
  }),
);
