import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route } from "./routes/_chat.index";

describe("home route", () => {
  it("lands on the Factory instead of starting a new thread", () => {
    let thrown: unknown;
    try {
      Route.options.beforeLoad?.({} as never);
    } catch (error) {
      thrown = error;
    }

    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ options: { to: "/factory", replace: true } });
  });
});
