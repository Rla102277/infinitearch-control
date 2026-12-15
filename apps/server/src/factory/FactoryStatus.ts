import * as NodeOS from "node:os";

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";

import {
  type CollectCache,
  collectStatus,
  type Crews,
  MAX_STATUS_BYTES,
  PROBE_EVERY_MS,
  probeCrews,
  runIn,
} from "../../../../factory/workflows/lib/factory-status.ts";
import * as ServerConfig from "../config.ts";

export class FactoryStatus extends Context.Service<
  FactoryStatus,
  {
    /** The status document as JSON text, collected from this app on demand, or null before any. */
    readonly read: () => Effect.Effect<string | null>;
    /**
     * Forgets the cached document and the last probe, so the next read collects and probes. It
     * does so at most every two minutes, counted in memory, so a restart starts the count again.
     */
    readonly refresh: () => Effect.Effect<void>;
  }
>()("t3/factory/FactoryStatus") {}

const CACHE_MS = 20_000;
/** After a failed collection nothing is tried again for this long, so a broken source is not spawned at every poll. */
const RETRY_MS = 30_000;
/** `refresh` forgets the cache and the last probe at most this often, so a client cannot loop it. */
const REFRESH_EVERY_MS = 2 * 60_000;
/** The longest a whole collection may take, so a source that hangs can not hold the one flight. */
const COLLECTION_TIMEOUT = Duration.minutes(2);

export interface CollectInput {
  readonly now: number;
  /** The last document, whatever it held. */
  readonly previous: unknown;
  /** What the last probe answered, if one has: crews are not read again by a collection. */
  readonly crews: Crews | undefined;
  readonly cache: CollectCache;
  readonly signal: AbortSignal;
}
export type Collect = (input: CollectInput) => Promise<unknown>;

export interface ProbeInput {
  readonly now: number;
  readonly previous: unknown;
  readonly signal: AbortSignal;
}
export type Probe = (input: ProbeInput) => Promise<Crews>;

type Failure = "crashed" | "too-large" | "timeout";

const make = Effect.fn("FactoryStatus.make")(function* (collect: Collect, probe: Probe) {
  const scope = yield* Scope.Scope;
  const cache: CollectCache = {};
  let document: string | null = null;
  let previous: unknown;
  let crews: Crews | undefined;
  let collectedAt = 0;
  let retryAt = Number.NEGATIVE_INFINITY;
  let probedAt = Number.NEGATIVE_INFINITY;
  let refreshedAt = Number.NEGATIVE_INFINITY;
  let flight: Deferred.Deferred<void> | undefined;
  let probing = false;

  // A collection never rejects a source's failure, but nothing may blank the page: whatever
  // went wrong, the last document stays, and the category is all that is logged.
  const gather = Effect.fn("FactoryStatus.gather")(function* (now: number) {
    const failure = yield* Effect.promise((signal) =>
      collect({ now, previous, crews, cache, signal }),
    ).pipe(
      Effect.timeoutOption(COLLECTION_TIMEOUT),
      Effect.map((next): Failure | null => {
        if (Option.isNone(next)) return "timeout";
        const text = JSON.stringify(next.value);
        if (Buffer.byteLength(text, "utf8") > MAX_STATUS_BYTES) return "too-large";
        document = text;
        previous = next.value;
        collectedAt = now;
        return null;
      }),
      Effect.catchCauseIf(Cause.hasDies, () => Effect.succeed<Failure | null>("crashed")),
    );
    if (failure === null) return;
    // The wait starts when the collection ends, so a slow one is not retried at once.
    retryAt = (yield* Clock.currentTimeMillis) + RETRY_MS;
    yield* Effect.logWarning("factory.status collection failed").pipe(
      Effect.annotateLogs({ errorCategory: failure }),
    );
  });

  // The probe asks every crew a paid question and takes up to a minute, so a read never waits
  // for it, and it re-reads only the crews: its answers join the next collection. It lives in
  // the layer's scope, not in the reader that started it, so one reader leaving stops no one.
  const startProbe = (now: number) => {
    probing = true;
    probedAt = now;
    return Effect.promise((signal) => probe({ now, previous, signal })).pipe(
      Effect.map((answered) => {
        crews = answered;
      }),
      Effect.catchCauseIf(Cause.hasDies, () => Effect.void),
      Effect.ensuring(
        Effect.sync(() => {
          probing = false;
        }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  };

  const collection = Effect.fn("FactoryStatus.collection")(function* (now: number) {
    yield* gather(now);
    if (document !== null && !probing && now - probedAt >= PROBE_EVERY_MS) {
      yield* startProbe(now);
    }
  });

  const read = Effect.fn("FactoryStatus.read")(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (document !== null && (now - collectedAt < CACHE_MS || now < retryAt)) return document;
    if (document === null && now < retryAt) return null;
    // One collection at a time for every reader. It is set before anything can run.
    if (flight === undefined) {
      const done = Deferred.makeUnsafe<void>();
      flight = done;
      yield* collection(now).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            flight = undefined;
          }).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        ),
        Effect.forkIn(scope),
      );
    }
    yield* Deferred.await(flight);
    return document;
  });

  const refresh = Effect.fn("FactoryStatus.refresh")(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now - refreshedAt < REFRESH_EVERY_MS) return;
    refreshedAt = now;
    collectedAt = 0;
    retryAt = Number.NEGATIVE_INFINITY;
    probedAt = Number.NEGATIVE_INFINITY;
  });

  return FactoryStatus.of({ read, refresh });
});

export const layerWith = (collect: Collect, probe: Probe) =>
  Layer.effect(FactoryStatus, make(collect, probe));

export const layer = Layer.effect(
  FactoryStatus,
  Effect.gen(function* () {
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const home = NodeOS.homedir();
    const { username } = NodeOS.userInfo();
    return yield* make(
      ({ now, previous, crews, cache, signal }) =>
        collectStatus({
          home,
          now,
          previous,
          probeDue: false,
          ...(crews === undefined ? {} : { crews }),
          cache,
          run: runIn(home, username, signal, baseDir),
        }),
      ({ now, previous, signal }) =>
        probeCrews({ now, previous, run: runIn(home, username, signal, baseDir) }),
    );
  }),
);
