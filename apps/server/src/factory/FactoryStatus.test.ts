import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as FactoryStatus from "./FactoryStatus.ts";

const MINUTE = 60_000;

const crewsFrom = (now: number) =>
  ({ source: { ok: true, at: now, errorCategory: null }, from: "probe", rows: [] }) as const;

const withCollector = <A, E>(
  collect: FactoryStatus.Collect,
  use: Effect.Effect<A, E, FactoryStatus.FactoryStatus>,
  probe: FactoryStatus.Probe = async ({ now }) => crewsFrom(now),
) => Effect.provide(use, FactoryStatus.layerWith(collect, probe)).pipe(Effect.scoped);

it.effect("collects on the first read and serves the cached document for 20 seconds", () => {
  let collections = 0;
  return withCollector(
    async () => ({ schemaVersion: 1, collected: (collections += 1) }),
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      const first = yield* status.read();
      assert.equal(first, '{"schemaVersion":1,"collected":1}');
      yield* TestClock.adjust(19_000);
      assert.equal(yield* status.read(), first);
      assert.equal(collections, 1);
      yield* TestClock.adjust(2_000);
      assert.notEqual(yield* status.read(), first);
      assert.equal(collections, 2);
    }),
  );
});

it.effect("starts one collection for readers that arrive together", () => {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return Effect.gen(function* () {
    const started = yield* Queue.unbounded<void>();
    yield* withCollector(
      async () => {
        calls += 1;
        Queue.offerUnsafe(started, undefined);
        await gate;
        return { schemaVersion: 1 };
      },
      Effect.gen(function* () {
        const status = yield* FactoryStatus.FactoryStatus;
        const readers = [
          yield* Effect.forkChild(status.read()),
          yield* Effect.forkChild(status.read()),
        ];
        yield* Queue.take(started);
        release();
        const texts = yield* Effect.forEach(readers, Fiber.join);
        assert.deepEqual(texts, ['{"schemaVersion":1}', '{"schemaVersion":1}']);
        assert.equal(calls, 1);
      }),
    );
  });
});

it.effect("keeps the last document when a later collection fails", () => {
  let fail = false;
  return withCollector(
    async () => {
      if (fail) throw new Error("synthetic failure");
      return { schemaVersion: 1, ok: true };
    },
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      const first = yield* status.read();
      fail = true;
      yield* TestClock.adjust(MINUTE);
      assert.equal(yield* status.read(), first);
    }),
  );
});

it.effect("has no document, not a failure, when the first collection fails", () =>
  withCollector(
    async () => {
      throw new Error("synthetic failure");
    },
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      assert.equal(yield* status.read(), null);
    }),
  ),
);

it.effect(
  "waits 30 seconds before it collects again after a collection failed or was too large",
  () => {
    let collections = 0;
    let mode: "crash" | "large" | "ok" = "crash";
    return withCollector(
      async () => {
        collections += 1;
        if (mode === "crash") throw new Error("synthetic failure");
        if (mode === "large") return { schemaVersion: 1, filler: "x".repeat(64 * 1024) };
        return { schemaVersion: 1 };
      },
      Effect.gen(function* () {
        const status = yield* FactoryStatus.FactoryStatus;
        assert.equal(yield* status.read(), null);
        assert.equal(yield* status.read(), null);
        assert.equal(collections, 1);
        mode = "large";
        yield* TestClock.adjust(31_000);
        assert.equal(yield* status.read(), null);
        assert.equal(collections, 2);
        mode = "ok";
        yield* TestClock.adjust(10_000);
        assert.equal(yield* status.read(), null);
        assert.equal(collections, 2);
        yield* TestClock.adjust(21_000);
        assert.equal(yield* status.read(), '{"schemaVersion":1}');
        assert.equal(collections, 3);
      }),
    );
  },
);

it.effect("does not take a document larger than the limit", () =>
  withCollector(
    async () => ({ schemaVersion: 1, filler: "x".repeat(64 * 1024) }),
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      assert.equal(yield* status.read(), null);
    }),
  ),
);

it.effect(
  "probes at most every 15 minutes, only the crews, and not again within two minutes of a refresh",
  () =>
    Effect.gen(function* () {
      const probes = yield* Queue.unbounded<void>();
      let collections = 0;
      yield* withCollector(
        async () => ({ schemaVersion: 1, collected: (collections += 1) }),
        Effect.gen(function* () {
          const status = yield* FactoryStatus.FactoryStatus;
          yield* status.read();
          yield* Queue.take(probes);
          yield* TestClock.adjust(14 * MINUTE);
          yield* status.read();
          yield* TestClock.adjust(2 * MINUTE);
          yield* status.read();
          yield* Queue.take(probes);
          assert.equal(yield* Queue.size(probes), 0);
          // A refresh right after is refused: it neither collects nor probes sooner.
          yield* status.refresh();
          yield* status.read();
          assert.equal(yield* Queue.size(probes), 0);
          yield* TestClock.adjust(3 * MINUTE);
          yield* status.refresh();
          yield* status.read();
          yield* Queue.take(probes);
          assert.equal(collections, 5);
        }),
        async ({ now }) => {
          Queue.offerUnsafe(probes, undefined);
          return crewsFrom(now);
        },
      );
    }),
);

it.effect(
  "keeps one collection at a time while a probe is running, and the older never wins",
  () => {
    let collections = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return Effect.gen(function* () {
      const probeStarted = yield* Queue.unbounded<void>();
      yield* withCollector(
        async ({ crews }) => ({
          schemaVersion: 1,
          collected: (collections += 1),
          crewsAt: crews?.source.at ?? null,
        }),
        Effect.gen(function* () {
          const status = yield* FactoryStatus.FactoryStatus;
          const first = yield* status.read();
          assert.equal(first, '{"schemaVersion":1,"collected":1,"crewsAt":null}');
          yield* Queue.take(probeStarted);
          // The probe is still running: a read after the cache expires collects once, without it.
          yield* TestClock.adjust(21_000);
          const during = yield* Effect.forEach([status.read(), status.read()], (read) =>
            Effect.forkChild(read),
          ).pipe(Effect.flatMap(Effect.forEach(Fiber.join)));
          assert.deepEqual(during, [
            '{"schemaVersion":1,"collected":2,"crewsAt":null}',
            '{"schemaVersion":1,"collected":2,"crewsAt":null}',
          ]);
          assert.equal(collections, 2);
          // When the probe ends, its crews join the next collection and nothing else changes.
          release();
          yield* TestClock.adjust(21_000);
          assert.equal(yield* status.read(), '{"schemaVersion":1,"collected":3,"crewsAt":0}');
          assert.equal(collections, 3);
        }),
        async ({ now }) => {
          Queue.offerUnsafe(probeStarted, undefined);
          await gate;
          return crewsFrom(now);
        },
      );
    });
  },
);

it.effect("ends a collection that hangs after 2 minutes, and waits 30 seconds from then", () => {
  let collections = 0;
  return withCollector(
    () => {
      collections += 1;
      return new Promise(() => {});
    },
    Effect.gen(function* () {
      const status = yield* FactoryStatus.FactoryStatus;
      const reader = yield* Effect.forkChild(status.read());
      yield* TestClock.adjust(2 * MINUTE);
      assert.equal(yield* Fiber.join(reader), null);
      assert.equal(collections, 1);
      yield* TestClock.adjust(29_000);
      assert.equal(yield* status.read(), null);
      assert.equal(collections, 1);
      yield* TestClock.adjust(2_000);
      const again = yield* Effect.forkChild(status.read());
      yield* TestClock.adjust(2 * MINUTE);
      assert.equal(yield* Fiber.join(again), null);
      assert.equal(collections, 2);
    }),
  );
});
