import {
  FactoryRoster as FactoryRosterSchema,
  FactoryRosterError,
  FACTORY_ROSTER_MAX_SEATS,
  type FactoryRosterAddInput,
  type FactoryRosterRemoveInput,
  type FactoryRosterSeat as RosterSeat,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import {
  KeyValues,
  layerKeyValues,
  store,
  type StoreValueError,
} from "../workflows/stepServices.ts";

const DEFAULT_SEATS: ReadonlyArray<Omit<RosterSeat, "id">> = [
  { name: "CTO", role: "CTO", provider: "claudeAgent", model: "claude-opus-5-5" },
  { name: "Product Manager", role: "PM", provider: "claudeAgent", model: "claude-sonnet-5-5" },
  { name: "Foreman", role: "Foreman", provider: "claudeAgent", model: "claude-sonnet-5-5" },
  {
    name: "Security and Risk",
    role: "Security",
    provider: "claudeAgent",
    model: "claude-opus-5-5",
  },
  { name: "Design lead", role: "Design lead", provider: "", model: "" },
  { name: "QA", role: "QA", provider: "", model: "" },
  { name: "Reviewer A", role: "Reviewer", provider: "", model: "" },
  { name: "Reviewer B", role: "Reviewer", provider: "", model: "" },
  { name: "Integrator", role: "Integrator", provider: "", model: "" },
  { name: "Senior 1", role: "Senior", provider: "", model: "" },
  { name: "Senior 2", role: "Senior", provider: "", model: "" },
  { name: "Junior 1", role: "Junior", provider: "", model: "" },
  { name: "Junior 2", role: "Junior", provider: "", model: "" },
  { name: "Junior 3", role: "Junior", provider: "", model: "" },
  { name: "Junior 4", role: "Junior", provider: "", model: "" },
  { name: "Junior 5", role: "Junior", provider: "", model: "" },
];

const rosterEntry = store.entry("factory.roster", FactoryRosterSchema);
const full = () => new FactoryRosterError({ reason: "full" });
const missing = () => new FactoryRosterError({ reason: "not-found" });
const failed = () => new FactoryRosterError({ reason: "failed" });
const isRosterError = Schema.is(FactoryRosterError);

export class FactoryRoster extends Context.Service<
  FactoryRoster,
  {
    readonly read: () => Effect.Effect<FactoryRosterSchema, FactoryRosterError>;
    readonly add: (
      input: FactoryRosterAddInput,
    ) => Effect.Effect<FactoryRosterSchema, FactoryRosterError>;
    readonly remove: (
      input: FactoryRosterRemoveInput,
    ) => Effect.Effect<FactoryRosterSchema, FactoryRosterError>;
  }
>()("t3/factory/FactoryRoster") {}

const make = Effect.gen(function* () {
  const keyValues = yield* KeyValues;
  const random = yield* SecureRandom.SecureRandom;

  const guarded = <A>(
    effect: Effect.Effect<A, FactoryRosterError | StoreValueError | Schema.SchemaError, KeyValues>,
  ) =>
    effect.pipe(
      Effect.provideService(KeyValues, keyValues),
      Effect.mapError((error) => (isRosterError(error) ? error : failed())),
      Effect.catchCauseIf(Cause.hasDies, () =>
        Effect.logWarning("A factory roster operation stopped on a defect.").pipe(
          Effect.andThen(Effect.fail(failed())),
        ),
      ),
    );

  const read = Effect.fn("FactoryRoster.read")(function* () {
    const current = yield* rosterEntry.get;
    if (Option.isSome(current)) return current.value;

    const seed = yield* Effect.forEach(DEFAULT_SEATS, (seat) =>
      random.uuidV4().pipe(Effect.map((id) => ({ id, ...seat }))),
    );
    const saved = yield* rosterEntry.update((stored) => Option.getOrElse(stored, () => seed));
    return Option.getOrElse(saved, () => seed);
  }, guarded);

  const add = Effect.fn("FactoryRoster.add")(function* (input: FactoryRosterAddInput) {
    yield* read();
    const id = yield* random.uuidV4();
    return yield* store.transaction(
      Effect.gen(function* () {
        const current = yield* rosterEntry.get;
        const seats = Option.getOrElse(current, () => []);
        if (seats.length >= FACTORY_ROSTER_MAX_SEATS) return yield* full();
        const next = [...seats, { id, ...input, name: input.name.trim() }];
        yield* rosterEntry.set(next);
        return next;
      }),
    );
  }, guarded);

  const remove = Effect.fn("FactoryRoster.remove")(function* (input: FactoryRosterRemoveInput) {
    yield* read();
    return yield* store.transaction(
      Effect.gen(function* () {
        const current = yield* rosterEntry.get;
        const seats = Option.getOrElse(current, () => []);
        if (!seats.some((seat) => seat.id === input.id)) return yield* missing();
        const next = seats.filter((seat) => seat.id !== input.id);
        yield* rosterEntry.set(next);
        return next;
      }),
    );
  }, guarded);

  return FactoryRoster.of({ read, add, remove });
});

export const layerWithKeyValues = Layer.effect(FactoryRoster, make);

export const layer = layerWithKeyValues.pipe(Layer.provide(layerKeyValues));
