/**
 * The only writes the Factory page makes. Each hook returns the same shape so a panel can wire its
 * button now; the factory-actions job replaces the bodies with real server calls.
 */
export type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "unavailable" | "failed" };

export interface FactoryAction<Input> {
  readonly available: boolean;
  readonly pending: boolean;
  readonly run: (input: Input) => Promise<ActionResult>;
}

const unavailable = <Input>(): FactoryAction<Input> => ({
  available: false,
  pending: false,
  run: async () => ({ ok: false, reason: "unavailable" }),
});

/** Message the Foreman chat of a project; `steer` interrupts the running turn. */
export const foremanSendAction = () =>
  unavailable<{ readonly project: string; readonly text: string; readonly steer?: boolean }>();

/** Run the capacity probe now. */
export const checkNowAction = () => unavailable<Record<string, never>>();

/** Answer a Needs you item that is a choice (a pick or a decision). */
export const answerNeedAction = () =>
  unavailable<{ readonly id: string; readonly answer: string }>();

/** Save a spec for a project, in the house format. */
export const saveSpecAction = () =>
  unavailable<{ readonly project: string; readonly text: string }>();
