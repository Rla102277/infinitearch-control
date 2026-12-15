import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { FactoryRosterAddInput } from "@t3tools/contracts";
import { KeyValues } from "../workflows/stepServices.ts";
import * as FactoryRoster from "./FactoryRoster.ts";

const makeKeyValues = () => {
  const threadRecord = '{"thread":"keep"}';
  const workerRecord = '{"worker":"keep"}';
  const values = new Map([
    ["threads", threadRecord],
    ["workers", workerRecord],
  ]);
  const touched: string[] = [];
  const service = KeyValues.of({
    get: (key) => Effect.sync(() => (touched.push(key), values.get(key))),
    set: (key, valueJson) =>
      Effect.sync(() => {
        touched.push(key);
        values.set(key, valueJson);
      }),
    delete: (key) =>
      Effect.sync(() => {
        touched.push(key);
        values.delete(key);
      }),
    list: (prefix) =>
      Effect.sync(() =>
        [...values.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, valueJson]) => ({ key, valueJson })),
      ),
    transaction: (effect) => effect,
  });
  return { service, values, touched, threadRecord, workerRecord };
};

it.effect("seeds once, adds and removes seats without touching thread or worker records", () => {
  const stored = makeKeyValues();
  return Effect.gen(function* () {
    const roster = yield* FactoryRoster.FactoryRoster;
    const first = yield* roster.read();
    const repeated = yield* roster.read();

    assert.equal(first.length, 16);
    assert.deepEqual(repeated, first);
    assert.equal(new Set(first.map((seat) => seat.id)).size, first.length);
    assert.deepEqual(
      first.map((seat) => seat.name),
      [
        "CTO",
        "Product Manager",
        "Foreman",
        "Security and Risk",
        "Design lead",
        "QA",
        "Reviewer A",
        "Reviewer B",
        "Integrator",
        "Senior 1",
        "Senior 2",
        "Junior 1",
        "Junior 2",
        "Junior 3",
        "Junior 4",
        "Junior 5",
      ],
    );
    assert.deepEqual(
      first.slice(0, 4).map(({ name, role, provider, model }) => [name, role, provider, model]),
      [
        ["CTO", "CTO", "claudeAgent", "claude-opus-5-5"],
        ["Product Manager", "PM", "claudeAgent", "claude-sonnet-5-5"],
        ["Foreman", "Foreman", "claudeAgent", "claude-sonnet-5-5"],
        ["Security and Risk", "Security", "claudeAgent", "claude-opus-5-5"],
      ],
    );
    assert.deepEqual(
      first.slice(4).map(({ provider, model }) => [provider, model]),
      Array.from({ length: 12 }, () => ["", ""]),
    );

    const removed = yield* roster.remove({ id: first[0]!.id });
    assert.equal(removed.length, 15);
    assert.equal(
      removed.some((seat) => seat.id === first[0]!.id),
      false,
    );
    assert.equal(
      (yield* roster.read()).some((seat) => seat.id === first[0]!.id),
      false,
    );

    const added = yield* roster.add({
      name: " Reviewer C ",
      role: "Reviewer",
      provider: "grok",
      model: "grok-build-1",
    });
    const hire = added.find((seat) => seat.name === "Reviewer C");
    assert.ok(hire);
    assert.notEqual(hire.id, "Reviewer C");
    assert.deepEqual(
      { name: hire.name, role: hire.role, provider: hire.provider, model: hire.model },
      { name: "Reviewer C", role: "Reviewer", provider: "grok", model: "grok-build-1" },
    );
    assert.equal(
      (yield* roster.remove({ id: hire.id })).some((seat) => seat.id === hire.id),
      false,
    );
    const missing = yield* Effect.flip(roster.remove({ id: "missing-seat" }));
    assert.equal(missing.reason, "not-found");

    assert.equal(stored.values.get("threads"), stored.threadRecord);
    assert.equal(stored.values.get("workers"), stored.workerRecord);
    assert.deepEqual([...new Set(stored.touched)], ["factory.roster"]);
  }).pipe(
    Effect.provide(
      FactoryRoster.layerWithKeyValues.pipe(
        Layer.provide(
          Layer.mergeAll(Layer.succeed(KeyValues, stored.service), NodeCrypto.layerSecureRandom),
        ),
      ),
    ),
  );
});

it.effect("caps the saved roster at 40 seats", () => {
  const stored = makeKeyValues();
  return Effect.gen(function* () {
    const roster = yield* FactoryRoster.FactoryRoster;
    yield* roster.read();
    yield* Effect.forEach(
      Array.from({ length: 24 }, (_, index) => index),
      (index) =>
        roster.add({
          name: `Seat ${index}`,
          role: "Junior",
          provider: "",
          model: "",
        }),
    );

    const error = yield* Effect.flip(
      roster.add({ name: "Over limit", role: "Junior", provider: "", model: "" }),
    );
    assert.equal(error.reason, "full");
  }).pipe(
    Effect.provide(
      FactoryRoster.layerWithKeyValues.pipe(
        Layer.provide(
          Layer.mergeAll(Layer.succeed(KeyValues, stored.service), NodeCrypto.layerSecureRandom),
        ),
      ),
    ),
  );
});

it("rejects blank names and NUL characters at the server request schema", () => {
  const decode = Schema.decodeUnknownExit(FactoryRosterAddInput);
  const valid = { name: "Reviewer", role: "Reviewer", provider: "codex", model: "gpt-6-luna" };
  assert.equal(Exit.isSuccess(decode(valid)), true);
  assert.equal(Exit.isFailure(decode({ ...valid, name: " \n " })), true);
  assert.equal(Exit.isFailure(decode({ ...valid, name: "invalid\0name" })), true);
  assert.equal(Exit.isFailure(decode({ ...valid, provider: "bad\0provider" })), true);
  assert.equal(Exit.isFailure(decode({ ...valid, model: "bad\0model" })), true);
});
