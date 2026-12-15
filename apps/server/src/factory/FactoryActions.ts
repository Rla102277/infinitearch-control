import * as NodeOS from "node:os";

import {
  FactoryActionError,
  FactoryForemanThreadsResult,
  type FactoryAnswerNeedInput,
  type FactoryForemanThread,
  type FactorySaveForemanThreadInput,
  type FactorySaveSpecInput,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  crewRow,
  MAX_STATUS_BYTES,
  type Program,
  type Run,
  runIn,
} from "../../../../factory/workflows/lib/factory-status.ts";
import {
  KeyValues,
  layerKeyValues,
  store,
  type StoreValueError,
} from "../workflows/stepServices.ts";

/** The programs of this Mac that the actions may start. */
export class FactoryPrograms extends Context.Service<
  FactoryPrograms,
  {
    /** Never through a shell. What a failed program printed is dropped. */
    readonly run: (
      program: "probe",
      args: ReadonlyArray<string>,
    ) => Effect.Effect<Awaited<ReturnType<Run>>>;
  }
>()("t3/factory/FactoryActions/FactoryPrograms") {}

const layerPrograms = Layer.sync(FactoryPrograms, () => {
  const home = NodeOS.homedir();
  const { username } = NodeOS.userInfo();
  return FactoryPrograms.of({
    run: Effect.fn("FactoryPrograms.run")((program, args) =>
      Effect.promise((signal) => runIn(home, username, signal)(program as Program, args)),
    ),
  });
});

/** The only writes the Factory page makes. */
export class FactoryActions extends Context.Service<
  FactoryActions,
  {
    /** Each project's Foreman thread, as last saved. */
    readonly foremanThreads: () => Effect.Effect<
      Readonly<Record<string, FactoryForemanThread>>,
      FactoryActionError
    >;
    readonly saveForemanThread: (
      input: FactorySaveForemanThreadInput,
    ) => Effect.Effect<void, FactoryActionError>;
    readonly checkNow: () => Effect.Effect<void, FactoryActionError>;
    readonly answerNeed: (input: FactoryAnswerNeedInput) => Effect.Effect<void, FactoryActionError>;
    readonly saveSpec: (input: FactorySaveSpecInput) => Effect.Effect<void, FactoryActionError>;
  }
>()("t3/factory/FactoryActions") {}

const CHECK_EVERY_MS = 60_000;
const MAX_ANSWERS = 200;

const { optionalKey } = Schema;
const Targets = Schema.Struct({
  projects: Schema.Array(Schema.Struct({ key: Schema.String })),
  needsYou: optionalKey(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        kind: Schema.String,
        choices: Schema.Array(Schema.String),
      }),
    ),
  ),
});
const targetsEntry = store.entry("factory.status", Targets);
const StatusDocument = Schema.StructWithRest(
  Schema.Struct({ sources: Schema.Record(Schema.String, Schema.Json) }),
  [Schema.Record(Schema.String, Schema.Json)],
);
const statusEntry = store.entry("factory.status", StatusDocument);
const encodeStatus = Schema.encodeEffect(Schema.fromJsonString(StatusDocument));
const probedAtEntry = store.entry("factory.probe.at", Schema.Number);
const Answers = Schema.Record(
  Schema.String,
  Schema.Struct({ answer: Schema.String, answeredAt: Schema.Number }),
);
const answersEntry = store.entry("factory.answers", Answers);
// Stored loosely so one bad entry cannot hide the others; `validPicks` holds every read to the contract.
const foremanThreadsEntry = store.entry(
  "factory.foremanThreads",
  Schema.Record(Schema.String, Schema.Json),
);
const isPick = Schema.is(FactoryForemanThreadsResult);
const validPicks = (stored: Option.Option<Readonly<Record<string, Schema.Json>>>) =>
  Object.fromEntries(
    Object.entries(Option.getOrElse(stored, () => ({}))).filter(([project, thread]) =>
      isPick({ [project]: thread }),
    ),
  ) as typeof FactoryForemanThreadsResult.Type;
const specsEntry = store.entry(
  "factory.specs",
  Schema.Record(Schema.String, Schema.Struct({ text: Schema.String, savedAt: Schema.Number })),
);

const decodeProbe = Schema.decodeEffect(
  Schema.fromJsonString(Schema.NonEmptyArray(Schema.Record(Schema.String, Schema.Unknown))),
);

const failed = () => new FactoryActionError({ reason: "failed" });
const notCurrent = () => new FactoryActionError({ reason: "not-current" });
const isFactoryActionError = Schema.is(FactoryActionError);

const make = Effect.gen(function* () {
  const keyValues = yield* KeyValues;
  const programs = yield* FactoryPrograms;
  const probing = yield* Semaphore.make(1);
  let lastCheckAt = -CHECK_EVERY_MS;

  /** Every other failure, defects too, reaches the page as one fixed sentence. */
  const guarded = <A>(
    effect: Effect.Effect<A, FactoryActionError | StoreValueError | Schema.SchemaError, KeyValues>,
  ) =>
    effect.pipe(
      Effect.provideService(KeyValues, keyValues),
      Effect.mapError((error) => (isFactoryActionError(error) ? error : failed())),
      Effect.catchCauseIf(Cause.hasDies, () =>
        Effect.logWarning("A factory action stopped on a defect.").pipe(
          Effect.andThen(Effect.fail(failed())),
        ),
      ),
    );

  const run = Effect.fn("FactoryActions.run")(function* (
    program: "probe",
    args: ReadonlyArray<string>,
  ) {
    const output = yield* programs.run(program, args);
    if (output.ok) return output.stdout;
    yield* Effect.logWarning("A factory program failed.", {
      program,
      errorCategory: output.errorCategory,
    });
    return yield* failed();
  });

  const targets = targetsEntry.get.pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.fail(notCurrent()), onSome: Effect.succeed }),
    ),
  );

  const foremanThreads = Effect.fn("FactoryActions.foremanThreads")(function* () {
    return validPicks(yield* foremanThreadsEntry.get);
  }, guarded);

  const saveForemanThread = Effect.fn("FactoryActions.saveForemanThread")(function* (
    input: FactorySaveForemanThreadInput,
  ) {
    const { projects } = yield* targets;
    if (!projects.some(({ key }) => key === input.project)) return yield* notCurrent();
    yield* foremanThreadsEntry.update((current) => {
      const others = Object.entries(validPicks(current)).filter(
        ([project]) => project !== input.project,
      );
      return Object.fromEntries(
        input.thread === null ? others : [...others, [input.project, input.thread]],
      );
    });
  }, guarded);

  const probe = Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    if (startedAt - lastCheckAt < CHECK_EVERY_MS) {
      return yield* new FactoryActionError({ reason: "too-soon" });
    }
    // Checked first: each run sends a paid prompt to every crew.
    if (Option.isNone(yield* statusEntry.get)) return yield* notCurrent();
    lastCheckAt = startedAt;
    const rows = yield* decodeProbe(yield* run("probe", []));
    const checkedAt = yield* Clock.currentTimeMillis;
    yield* store.transaction(
      Effect.gen(function* () {
        const status = yield* statusEntry.get;
        if (Option.isNone(status)) return yield* notCurrent();
        const next = {
          ...status.value,
          sources: {
            ...status.value.sources,
            crews: { ok: true, at: checkedAt, errorCategory: null },
          },
          crews: rows.map((row) => crewRow(row, checkedAt)),
        };
        // The page reads nothing above the limit. `factory-status` cuts other rows to make room, so
        // forgetting the last probe hands this one to its next run.
        if (Buffer.byteLength(yield* encodeStatus(next), "utf8") > MAX_STATUS_BYTES) {
          return yield* probedAtEntry.delete;
        }
        yield* statusEntry.set(next);
        yield* probedAtEntry.set(checkedAt);
      }),
    );
  });
  const checkNow = Effect.fn("FactoryActions.checkNow")(function* () {
    const ran = yield* probing.withPermitsIfAvailable(1)(probe);
    if (Option.isNone(ran)) return yield* new FactoryActionError({ reason: "too-soon" });
  }, guarded);

  const answerNeed = Effect.fn("FactoryActions.answerNeed")(function* (
    input: FactoryAnswerNeedInput,
  ) {
    const { needsYou = [] } = yield* targets;
    const need = needsYou.find(({ key }) => key === input.id);
    if (need === undefined || (need.kind !== "blind-pick" && need.kind !== "decision")) {
      return yield* notCurrent();
    }
    if (!need.choices.includes(input.answer)) return yield* notCurrent();
    const answeredAt = yield* Clock.currentTimeMillis;
    yield* answersEntry.update((current) => {
      const kept = Object.entries(Option.getOrElse(current, (): typeof Answers.Type => ({})))
        .filter(([id]) => id !== input.id)
        .toSorted(([, a], [, b]) => b.answeredAt - a.answeredAt)
        .slice(0, MAX_ANSWERS - 1);
      return Object.fromEntries([[input.id, { answer: input.answer, answeredAt }], ...kept]);
    });
  }, guarded);

  const saveSpec = Effect.fn("FactoryActions.saveSpec")(function* (input: FactorySaveSpecInput) {
    const { projects } = yield* targets;
    if (!projects.some(({ key }) => key === input.project)) return yield* notCurrent();
    const savedAt = yield* Clock.currentTimeMillis;
    yield* specsEntry.update((current) => ({
      ...Option.getOrElse(current, () => ({})),
      [input.project]: { text: input.text, savedAt },
    }));
  }, guarded);

  return FactoryActions.of({
    foremanThreads,
    saveForemanThread,
    checkNow,
    answerNeed,
    saveSpec,
  });
});

/** Without the programs, so a test never starts a real one. */
export const layerWithPrograms = Layer.effect(FactoryActions, make).pipe(
  Layer.provide(layerKeyValues),
);

export const layer = layerWithPrograms.pipe(Layer.provide(layerPrograms));
