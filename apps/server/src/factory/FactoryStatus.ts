import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { KeyValues, layerKeyValues } from "../workflows/stepServices.ts";

export class FactoryStatus extends Context.Service<
  FactoryStatus,
  { readonly read: () => Effect.Effect<string | null> }
>()("t3/factory/FactoryStatus") {}

const make = Effect.gen(function* () {
  const keyValues = yield* KeyValues;
  const read = Effect.fn("FactoryStatus.read")(function* () {
    const value = yield* keyValues
      .get("factory.status")
      .pipe(Effect.catchCause(() => Effect.undefined));
    return value ?? null;
  });
  return FactoryStatus.of({ read });
});

export const layer = Layer.effect(FactoryStatus, make).pipe(Layer.provide(layerKeyValues));
