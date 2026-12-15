import { describe, expect, it } from "vite-plus/test";

import { answerNeedAction, checkNowAction, foremanSendAction, saveSpecAction } from "./actions";

describe("factory actions", () => {
  it("are unavailable until the server side lands", async () => {
    for (const action of [
      foremanSendAction(),
      checkNowAction(),
      answerNeedAction(),
      saveSpecAction(),
    ]) {
      expect(action.available).toBe(false);
      expect(await action.run({} as never)).toEqual({ ok: false, reason: "unavailable" });
    }
  });
});
