import * as Result from "effect/Result";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import "~/index.css";
import { render } from "../../../../test/render";
import type { FactoryAction, ForemanSendInput } from "../../actions";
import { decodeFactoryStatus, type FactoryStatus } from "../../types";
import fixture from "../../fixtures/factory-status.synthetic.json";
import { ForemanEntryView, ForemanPanel } from "../ForemanPanel";
import type { ForemanSendResult } from "./send";
import type { ForemanPick, ForemanThreadRow } from "./threads";

const NOW = 1_765_814_400_000;
const FIXTURE = Result.getOrThrow(decodeFactoryStatus(JSON.stringify(fixture)));
const PROJECT = FIXTURE.projects.find((project) => project.key === "synthetic-almanac");
if (PROJECT === undefined) throw new Error("The synthetic fixture needs the Almanac project.");
const STATUS: FactoryStatus = { ...FIXTURE, projects: [PROJECT] };

const ENVIRONMENT = "synthetic-environment";
const row = (threadId: string, overrides: Partial<ForemanThreadRow> = {}): ForemanThreadRow => ({
  environmentId: EnvironmentId.make(ENVIRONMENT),
  threadId: ThreadId.make(threadId),
  title: `Synthetic ${threadId}`,
  projectName: "Synthetic Almanac",
  environmentLabel: "Synthetic Mac",
  provider: "synthetic-provider",
  model: "Synthetic Model",
  state: "working",
  updatedAt: NOW - 120_000,
  archived: false,
  ...overrides,
});
const FOREMAN = row("foreman");
const OTHER = row("other", { state: "done" });
const threadOf = ({ environmentId, threadId }: ForemanThreadRow) => ({ environmentId, threadId });
const ready = (thread: ForemanThreadRow): ForemanPick => ({
  kind: "ready",
  thread: threadOf(thread),
  row: thread,
});
const projectScope = { scope: "project", rows: [FOREMAN, OTHER] } as const;
const REPLY = { text: "Wave 2 is moving. Two reviews are waiting.", at: NOW - 120_000 };

const sendAction = (available = true) => {
  const run = vi.fn(async (_input: ForemanSendInput): Promise<ForemanSendResult> => ({ ok: true }));
  const action: FactoryAction<ForemanSendInput, ForemanSendResult> = {
    available,
    pending: false,
    run,
  };
  return { action, run };
};

const renderView = (
  overrides: Partial<Parameters<typeof ForemanEntryView>[0]> = {},
  send = sendAction(),
) => {
  const onPick = vi.fn();
  const onPopOut = vi.fn();
  const screen = render(
    <ForemanEntryView
      project={PROJECT}
      candidates={projectScope}
      pick={ready(FOREMAN)}
      reply={REPLY}
      now={NOW}
      canPick
      onPick={onPick}
      onPopOut={onPopOut}
      send={send.action}
      {...overrides}
    />,
  );
  return { screen, onPick, onPopOut, send };
};

describe("Foreman panel", () => {
  it("checklist 1: picks one of this app's threads, newest first with provider and model", async () => {
    const { screen, onPick } = renderView();
    await using view = await screen;

    await userEvent.click(view.getByRole("combobox", { name: "Foreman thread Synthetic Almanac" }));
    await expect.element(view.getByRole("option", { name: /Synthetic other/ })).toBeInTheDocument();
    await expect
      .element(
        view
          .getByRole("option", {
            name: /Synthetic Almanac · Synthetic Mac · synthetic-provider · Synthetic Model · 2m ago/,
          })
          .first(),
      )
      .toBeInTheDocument();
    await userEvent.click(view.getByRole("option", { name: /Synthetic other/ }));

    expect(onPick).toHaveBeenCalledWith({
      environmentId: "synthetic-environment",
      threadId: "other",
    });
  });

  it("checklist 2: shows the picked thread's latest reply, state and update time", async () => {
    const { screen } = renderView();
    await using view = await screen;

    await expect
      .element(view.getByText("Wave 2 is moving. Two reviews are waiting."))
      .toBeInTheDocument();
    await expect.element(view.getByText("Working")).toBeInTheDocument();
    await expect.element(view.getByText("2m ago").first()).toBeInTheDocument();
  });

  it("checklist 2: says a thread has no reply yet and shows each state it can be in", async () => {
    const { screen } = renderView({
      reply: null,
      pick: ready(row("foreman", { state: "errored" })),
    });
    await using view = await screen;

    await expect.element(view.getByText("No reply yet")).toBeInTheDocument();
    await expect.element(view.getByText("Errored")).toBeInTheDocument();
  });

  it("checklist 3: sends a message to the picked thread and queues it unless steering", async () => {
    const send = sendAction();
    const { screen } = renderView({}, send);
    await using view = await screen;

    await userEvent.type(view.getByRole("textbox", { name: "Message the Foreman" }), "Go on");
    await userEvent.click(view.getByRole("button", { name: "Send message" }));
    expect(send.run).toHaveBeenLastCalledWith({ project: "synthetic-almanac", text: "Go on" });
    await expect.element(view.getByText("Message sent.")).toBeInTheDocument();

    await userEvent.type(view.getByRole("textbox", { name: "Message the Foreman" }), "Now");
    await userEvent.click(view.getByRole("switch", { name: "Steer the running turn" }));
    await userEvent.click(view.getByRole("button", { name: "Send message" }));
    expect(send.run).toHaveBeenLastCalledWith({
      project: "synthetic-almanac",
      text: "Now",
      steer: true,
    });
  });

  it("checklist 3: keeps steering off unless the Foreman is working, and says why", async () => {
    const { screen } = renderView({ pick: ready(OTHER) });
    await using view = await screen;

    expect(view.getByRole("switch", { name: "Steer the running turn" })).toBeDisabled();
    await expect
      .element(view.getByText(/Steering is only possible while the Foreman is working/))
      .toBeInTheDocument();
  });

  it("checklist 3: explains a message that cannot be sent and keeps the box on screen", async () => {
    const { screen } = renderView({ pick: { kind: "none" } }, sendAction());
    await using view = await screen;

    expect(view.getByRole("textbox", { name: "Message the Foreman" })).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Send message" })).toBeDisabled();
    await expect
      .element(view.getByText("Pick a Foreman thread to send it a message."))
      .toBeInTheDocument();
  });

  it("checklist 3: says when this connection may not send", async () => {
    const { screen } = renderView({}, sendAction(false));
    await using view = await screen;

    expect(view.getByRole("button", { name: "Send message" })).toBeDisabled();
    await expect
      .element(view.getByText("This connection cannot send messages."))
      .toBeInTheDocument();
  });

  it("checklist 4: opens the picked thread in this app, here or in its own window", async () => {
    const { screen, onPopOut } = renderView();
    await using view = await screen;

    await expect
      .element(view.getByRole("link", { name: "Open thread" }))
      .toHaveAttribute("href", "/synthetic-environment/foreman");
    await userEvent.click(view.getByRole("button", { name: "Open in new window" }));
    expect(onPopOut).toHaveBeenCalledTimes(1);
  });

  it("checklist 4: with no pick, says why nothing opens and keeps the picker one tap away", async () => {
    const { screen } = renderView({ pick: { kind: "none" }, reply: null });
    await using view = await screen;

    expect(view.getByRole("button", { name: "Open thread" })).toBeDisabled();
    expect(view.getByRole("button", { name: "Open in new window" })).toBeDisabled();
    await expect.element(view.getByText("Pick a thread to open it.")).toBeInTheDocument();
    await expect
      .element(view.getByText("No Foreman thread is picked. Choose one above."))
      .toBeInTheDocument();
    expect(view.getByRole("combobox", { name: "Foreman thread Synthetic Almanac" })).toBeEnabled();
  });

  it("checklist 4: shows a deleted or archived pick and lets another thread be picked", async () => {
    const thread = threadOf(FOREMAN);
    const gone = renderView({ pick: { kind: "gone", thread }, reply: null });
    {
      await using view = await gone.screen;
      await expect
        .element(
          view.getByText("The picked thread was deleted or is gone. Choose another one above."),
        )
        .toBeInTheDocument();
      expect(view.getByRole("button", { name: "Open thread" })).toBeDisabled();
      await userEvent.click(
        view.getByRole("combobox", { name: "Foreman thread Synthetic Almanac" }),
      );
      await userEvent.click(view.getByRole("option", { name: /Synthetic other/ }));
      expect(gone.onPick).toHaveBeenCalledWith({
        environmentId: "synthetic-environment",
        threadId: "other",
      });
    }

    const archived = renderView({
      pick: { kind: "archived", thread, row: row("foreman", { archived: true }) },
      reply: null,
    });
    await using view = await archived.screen;
    await expect
      .element(view.getByText("The picked thread is archived. Choose another one above."))
      .toBeInTheDocument();
    expect(view.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("checklist 1: with no matching app project, lists threads under a labelled All threads group", async () => {
    const { screen } = renderView({
      pick: { kind: "none" },
      reply: null,
      candidates: { scope: "all", rows: [OTHER] },
    });
    await using view = await screen;

    await expect
      .element(view.getByText(/No app project matches this one, so every thread you can operate/))
      .toBeInTheDocument();
    await userEvent.click(view.getByRole("combobox", { name: "Foreman thread Synthetic Almanac" }));
    await expect.element(page.getByText("All threads", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: /Synthetic other/ })).toBeInTheDocument();
  });

  it("checklist 3: tells the person when a message is not valid text", async () => {
    const send = sendAction();
    send.run.mockResolvedValueOnce({ ok: false, reason: "invalid-text" });
    const { screen } = renderView({}, send);
    await using view = await screen;

    await userEvent.type(view.getByRole("textbox", { name: "Message the Foreman" }), "Go on");
    await userEvent.click(view.getByRole("button", { name: "Send message" }));
    await expect
      .element(
        view.getByText(
          "A message needs some text, no NUL characters, and at most 4000 characters.",
        ),
      )
      .toBeInTheDocument();
  });

  it("checklist 1: the connected panel starts with no pick and says this app has no thread to pick", async () => {
    await using screen = await render(<ForemanPanel status={STATUS} now={NOW} />);

    await expect
      .element(
        screen.getByText("This app has no threads to pick yet. Start one, then pick it here."),
      )
      .toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });
});
