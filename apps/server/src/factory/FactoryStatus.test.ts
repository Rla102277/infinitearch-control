import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as FactoryStatus from "./FactoryStatus.ts";

const MINUTE = 60_000;

const withCollector = <A, E>(
  collect: FactoryStatus.Collect,
  use: Effect.Effect<A, E, FactoryStatus.FactoryStatus>,
) => Effect.provide(use, FactoryStatus.layerWith(collect)).pipe(Effect.scoped);

it.effect("collects on the first read and serves the cached document for 20 seconds", () => {
  const calls: Array<{ readonly probeDue: boolean }> = [];
  let foreground = 0;
  return Effect.gen(function* () {
    const probes = yield* Queue.unbounded<void>();
    yield* withCollector(
      async ({ probeDue }) => {
        calls.push({ probeDue });
        if (probeDue) Queue.offerUnsafe(probes, undefined);
        else foreground += 1;
        return { schemaVersion: 1, collected: foreground };
      },
      Effect.gen(function* () {
        const status = yield* FactoryStatus.FactoryStatus;
        const first = yield* status.read();
        assert.equal(first, '{"schemaVersion":1,"collected":1}');
        yield* TestClock.adjust(19_000);
        assert.equal(yield* status.read(), first);
        yield* Queue.take(probes);
        // One foreground collection, and the first probe in the background.
        assert.deepEqual(calls, [{ probeDue: false }, { probeDue: true }]);
        yield* TestClock.adjust(2_000);
        assert.notEqual(yield* status.read(), first);
      }),
    );
  });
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
      async ({ probeDue }) => {
        if (!probeDue) {
          calls += 1;
          Queue.offerUnsafe(started, undefined);
        }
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

it.effect("probes at most every 15 minutes and again when refreshed", () =>
  Effect.gen(function* () {
    const probes = yield* Queue.unbounded<void>();
    yield* withCollector(
      async ({ probeDue }) => {
        if (probeDue) Queue.offerUnsafe(probes, undefined);
        return { schemaVersion: 1 };
      },
      Effect.gen(function* () {
        const status = yield* FactoryStatus.FactoryStatus;
        yield* status.read();
        yield* Queue.take(probes);
        yield* TestClock.adjust(14 * MINUTE);
        yield* status.read();
        // Not yet due: the next probe to arrive is the one after the 15 minutes.
        yield* TestClock.adjust(2 * MINUTE);
        yield* status.read();
        yield* Queue.take(probes);
        assert.equal(yield* Queue.size(probes), 0);
        yield* status.refresh();
        yield* status.read();
        yield* Queue.take(probes);
      }),
    );
  }),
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
