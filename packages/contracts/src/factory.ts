import * as Schema from "effect/Schema";

import { EnvironmentId, ThreadId } from "./baseSchemas.ts";

export const FactoryStatusInput = Schema.Struct({});

export const FactoryStatusResult = Schema.NullOr(Schema.String);

const FACTORY_SPEC_MAX_BYTES = 64 * 1024;
const FACTORY_MESSAGE_MAX_CHARS = 4_000;
const FACTORY_SEAT_NAME_MAX_CHARS = 60;
const FACTORY_SEAT_VALUE_MAX_CHARS = 100;
export const FACTORY_ROSTER_MAX_SEATS = 40;

const Key = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100));
const withoutNul = Schema.makeFilter((text: string) => !text.includes("\0"), {
  expected: "text without NUL characters",
});
const RosterKey = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100), withoutNul);
const noControlCharacters = (text: string) => !/[\u0000-\u001f\u007f]/.test(text);
const isRosterName = Schema.makeFilter(
  (name: string) => name.trim() !== "" && noControlCharacters(name),
  { expected: "a nonblank name without control characters" },
);
const isProviderModelId = Schema.makeFilter(
  (value: string) =>
    value === "" || (noControlCharacters(value) && /^[A-Za-z0-9][A-Za-z0-9._:/@_-]*$/.test(value)),
  { expected: "an empty value or provider/model id using ASCII letters, numbers, . _ : / @ -" },
);
const isWritten = Schema.makeFilter(
  // A program argument ends at a NUL, so text that holds one cannot be passed on whole.
  (text: string) => text.trim() !== "" && !text.includes("\0"),
  { expected: "text without NUL characters that is not blank" },
);

/** What a message to a Foreman may be: written, without NUL characters, at most 4000 characters. */
export const FactoryMessageText = Schema.String.check(
  Schema.isMaxLength(FACTORY_MESSAGE_MAX_CHARS),
  isWritten,
);

const isPlainId = Schema.makeFilter((id: string) => id.length <= 100 && !id.includes("\0"), {
  expected: "an id of at most 100 characters without NUL characters",
});

/** A thread of this app: the environment it lives in and its id. */
export const FactoryForemanThread = Schema.Struct({
  environmentId: EnvironmentId.check(isPlainId),
  threadId: ThreadId.check(isPlainId),
});
export type FactoryForemanThread = typeof FactoryForemanThread.Type;

export const FactoryForemanThreadsInput = Schema.Struct({});
/** Each project's key, with the thread that is its Foreman. A project without a pick is absent. */
export const FactoryForemanThreadsResult = Schema.Record(Key, FactoryForemanThread);

export const FactorySaveForemanThreadInput = Schema.Struct({
  project: Key,
  /** Null clears the pick. */
  thread: Schema.NullOr(FactoryForemanThread),
});
export type FactorySaveForemanThreadInput = typeof FactorySaveForemanThreadInput.Type;

/** Takes nothing: the program and its arguments are fixed on the server. */
export const FactoryCheckNowInput = Schema.Struct({});

export const FactoryAnswerNeedInput = Schema.Struct({
  /** A `needsYou` row's `key` in the status document. */
  id: Key,
  /** One of that row's `choices`, word for word. */
  answer: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
});
export type FactoryAnswerNeedInput = typeof FactoryAnswerNeedInput.Type;

export const FactorySaveSpecInput = Schema.Struct({
  project: Key,
  text: Schema.String.check(
    Schema.makeFilter(
      (text: string) => new TextEncoder().encode(text).byteLength <= FACTORY_SPEC_MAX_BYTES,
      { expected: `at most ${FACTORY_SPEC_MAX_BYTES} bytes of UTF-8` },
    ),
    isWritten,
  ),
});
export type FactorySaveSpecInput = typeof FactorySaveSpecInput.Type;

export const FactoryRosterRoles = [
  "CTO",
  "PM",
  "Foreman",
  "Security",
  "Design lead",
  "QA",
  "Reviewer",
  "Integrator",
  "Senior",
  "Junior",
] as const;

export const FactoryRosterRole = Schema.Literals(FactoryRosterRoles);
export type FactoryRosterRole = typeof FactoryRosterRole.Type;

const StoredSeatName = Schema.String.check(Schema.isMaxLength(FACTORY_SEAT_NAME_MAX_CHARS));
const StoredSeatValue = Schema.String.check(Schema.isMaxLength(FACTORY_SEAT_VALUE_MAX_CHARS));
const AddSeatName = Schema.String.check(
  Schema.isMaxLength(FACTORY_SEAT_NAME_MAX_CHARS),
  isRosterName,
);
const AddSeatValue = Schema.String.check(
  Schema.isMaxLength(FACTORY_SEAT_VALUE_MAX_CHARS),
  isProviderModelId,
);

export const FactoryRosterSeat = Schema.Struct({
  id: RosterKey,
  name: StoredSeatName,
  role: FactoryRosterRole,
  provider: StoredSeatValue,
  model: StoredSeatValue,
});
export type FactoryRosterSeat = typeof FactoryRosterSeat.Type;

export const FactoryRoster = Schema.Array(FactoryRosterSeat).check(
  Schema.isMaxLength(FACTORY_ROSTER_MAX_SEATS),
);
export type FactoryRoster = typeof FactoryRoster.Type;

export const FactoryRosterReadInput = Schema.Struct({});

export const FactoryRosterAddInput = Schema.Struct({
  name: AddSeatName,
  role: FactoryRosterRole,
  provider: AddSeatValue,
  model: AddSeatValue,
});
export type FactoryRosterAddInput = typeof FactoryRosterAddInput.Type;

export const FactoryRosterRemoveInput = Schema.Struct({ id: RosterKey });
export type FactoryRosterRemoveInput = typeof FactoryRosterRemoveInput.Type;

const FACTORY_ROSTER_PROBLEMS = {
  full: "The factory roster already has 40 seats.",
  "not-found": "That seat is no longer in the factory roster.",
  failed: "The factory roster could not be changed.",
} as const;

export class FactoryRosterError extends Schema.TaggedError<FactoryRosterError>()(
  "FactoryRosterError",
  { reason: Schema.Literals(["full", "not-found", "failed"]) },
) {
  override get message(): string {
    return FACTORY_ROSTER_PROBLEMS[this.reason];
  }
}

const FACTORY_ACTION_PROBLEMS = {
  "not-current": "That is not in the factory's current status.",
  "too-soon": "The last check is still running or started less than a minute ago.",
  failed: "The factory could not do that.",
} as const;

/** Carries no cause: what a program printed may hold a path or a key. */
export class FactoryActionError extends Schema.TaggedError<FactoryActionError>()(
  "FactoryActionError",
  { reason: Schema.Literals(["not-current", "too-soon", "failed"]) },
) {
  override get message(): string {
    return FACTORY_ACTION_PROBLEMS[this.reason];
  }
}
