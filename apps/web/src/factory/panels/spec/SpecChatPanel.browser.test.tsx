import { expect, it } from "vite-plus/test";

import syntheticStatus from "../../fixtures/factory-status.synthetic.json";
import { render } from "../../../../test/render";
import type { FactoryStatus } from "../../types";
import { SpecChatPanel } from "../SpecChatPanel";
import { specDraftStorageKey } from "./specDraft";

it("checklist 33: renders the house format and keeps a project draft", async () => {
  const status = syntheticStatus as unknown as FactoryStatus;
  const key = specDraftStorageKey("synthetic-almanac");
  localStorage.removeItem(key);

  await using screen = await render(<SpecChatPanel status={status} now={1765814400000} />);

  await screen.getByRole("textbox", { name: "Goal" }).fill("Deliver the almanac");
  await screen.getByRole("button", { name: "Save draft locally" }).click();

  expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toMatchObject({
    goal: "Deliver the almanac",
  });
  expect(screen.getByRole("heading", { name: "Spec chat" })).toBeTruthy();
  expect(screen.getByText("Chat history")).toBeTruthy();
});

it("checklist 34: keeps sending disabled until the Foreman action is available", async () => {
  const status = syntheticStatus as unknown as FactoryStatus;
  await using screen = await render(<SpecChatPanel status={status} now={1765814400000} />);

  await expect.element(screen.getByRole("button", { name: "Send to Foreman" })).toBeDisabled();
  expect(screen.getByText("Project saving unavailable")).toBeTruthy();
});
