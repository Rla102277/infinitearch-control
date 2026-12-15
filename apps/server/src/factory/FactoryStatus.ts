import * as NodeOS from "node:os";

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

import {
  collectStatus,
  MAX_STATUS_BYTES,
  PROBE_EVERY_MS,
  runIn,
} from "../../../../factory/workflows/lib/factory-status.ts";
import * as ServerConfig from "../config.ts";

export class FactoryStatus extends Context.Service<
  FactoryStatus,
  {
    /** The status document as JSON text, collected from this app on demand, or null before any. */
    readonly read: () => Effect.Effect<string | null>;
    /** Forgets the cached document and the last probe, so the next read collects and probes. */
    readonly refresh: () => Effect.Effect<void>;
  }
>()("t3/factory/FactoryStatus") {}

const CACHE_MS = 20_000;

export interface CollectInput {
  readonly now: number;
  /** The last document, whatever it held. Crews are carried over from it between probes. */
  readonly previous: unknown;
  readonly probeDue: boolean;
  readonly signal: AbortSignal;
}
export type Collect = (input: CollectInput) => Promise<unknown>;

const make = Effect.fn("FactoryStatus.make")(function* (collect: Collect) {
  const scope = yield* Scope.Scope;
  let document: string | null = null;
  let previous: unknown;
  let collectedAt = 0;
  let probedAt = Number.NEGATIVE_INFINITY;
  let flight: Fiber.Fiber<void> | undefined;
  let probing = false;

  // A collection never rejects a source's failure, but nothing may blank the page: whatever
  // went wrong, the last document stays.
  const gather = (now: number, probeDue: boolean) =>
    Effect.promise((signal) => collect({ now, previous, probeDue, signal })).pipe(
      Effect.map((next) => {
        const text = JSON.stringify(next);
        if (Buffer.byteLength(text, "utf8") > MAX_STATUS_BYTES) return;
        document = text;
        previous = next;
        collectedAt = Math.max(collectedAt, now);
      }),
      Effect.catchCauseIf(Cause.hasDies, () => Effect.void),
    );

  // The probe asks every crew a paid question and takes up to a minute, so a read never waits
  // for it. Its answers join the document when it ends. It and the collections live in the
  // layer's scope, not in the reader that started them, so one reader leaving stops no one else's.
  const collection = Effect.fn("FactoryStatus.collection")(function* (now: number) {
    yield* gather(now, false);
    flight = undefined;
    if (probing || now - probedAt < PROBE_EVERY_MS) return;
    probing = true;
    probedAt = now;
    yield* Effect.forkIn(
      gather(now, true).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            probing = false;
          }),
        ),
      ),
      scope,
    );
  });

  const read = Effect.fn("FactoryStatus.read")(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (document !== null && now - collectedAt < CACHE_MS) return document;
    flight ??= yield* Effect.forkIn(collection(now), scope);
    yield* Fiber.join(flight);
    return document;
  });

  const refresh = () =>
    Effect.sync(() => {
      collectedAt = 0;
      probedAt = Number.NEGATIVE_INFINITY;
    });

  return FactoryStatus.of({ read, refresh });
});

export const layerWith = (collect: Collect) => Layer.effect(FactoryStatus, make(collect));

export const layer = Layer.effect(
  FactoryStatus,
  Effect.gen(function* () {
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const home = NodeOS.homedir();
    const { username } = NodeOS.userInfo();
    return yield* make(({ now, previous, probeDue, signal }) =>
      collectStatus({
        home,
        now,
        previous,
        probeDue,
        run: runIn(home, username, signal, baseDir),
      }),
    );
  }),
);
