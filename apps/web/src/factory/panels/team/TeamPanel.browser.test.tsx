import {
  ProviderDriverKind,
  ProviderInstanceId,
  type FactoryRosterAddInput,
  type FactoryRosterRemoveInput,
  type FactoryRosterSeat,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { useState } from "react";

import { act, render } from "../../../../test/render";
import type { FactoryRosterActionResult } from "../../actions";
import { deriveProviderInstanceEntries } from "../../../providerInstances";
import fixture from "../../fixtures/factory-status.synthetic.json";
import type { FactoryStatus } from "../../types";
import { TeamPanelView } from "../TeamPanel";

type Agent = FactoryStatus["agents"][number];
type Seat = NonNullable<FactoryStatus["seats"]>[number];

const agent = (extra: Partial<Agent> & { key: string; title: string }): Agent => ({
  kind: "chat",
  crew: "claude",
  state: "working",
  project: "synthetic-almanac",
  worktree: "synthetic-worktree",
  lastAssistantMessage: null,
  updatedAt: fixture.capturedAt,
  ...extra,
});

const FOREMAN = agent({ key: "a-foreman", title: "Foreman", worktree: "foreman" });
const SENIOR = agent({
  key: "a-senior",
  title: "Senior 1: build the ledger",
  crew: "grok",
  model: "grok-build-1",
  worktree: "ledger-panel",
});
const TEAMMATE = agent({
  key: "a-teammate",
  title: "Synthetic teammate",
  state: "waiting",
  parentKey: "a-foreman",
});

const seat = (id: string, name: string, extra: Partial<Seat> = {}): Seat => ({
  id,
  name,
  crew: null,
  model: null,
  agentKey: null,
  workerKey: null,
  ...extra,
});

// The org chart the workflow derives: every seat, with the foreman and a senior held.
const seats: ReadonlyArray<Seat> = [
  seat("cto", "CTO", { crew: "claude", model: "Opus" }),
  seat("product-manager", "Product Manager", { crew: "claude", model: "Sonnet" }),
  seat("foreman", "Foreman", { crew: "claude", model: "claude-sonnet-4", agentKey: "a-foreman" }),
  seat("security-risk", "Security and Risk", { crew: "claude", model: "Opus" }),
  seat("design-lead", "Design lead"),
  seat("qa", "QA"),
  seat("reviewer-a", "Reviewer A"),
  seat("reviewer-b", "Reviewer B"),
  seat("integrator", "Integrator"),
  seat("senior-1", "Senior 1", { crew: "grok", model: "grok-build-1", agentKey: "a-senior" }),
  seat("senior-2", "Senior 2"),
  seat("junior-1", "Junior 1"),
  seat("junior-2", "Junior 2"),
  seat("junior-3", "Junior 3"),
  seat("junior-4", "Junior 4"),
  seat("junior-5", "Junior 5"),
];

const statusWith = (
  agents: ReadonlyArray<Agent>,
  withSeats: ReadonlyArray<Seat> | null = seats,
): FactoryStatus => {
  const { seats: _fixtureSeats, ...rest } = fixture;
  return {
    ...rest,
    agents,
    workers: [],
    ...(withSeats === null ? {} : { seats: withSeats }),
  } as FactoryStatus;
};

const providerInstanceId = ProviderInstanceId.make("codex");
const claudeProviderInstanceId = ProviderInstanceId.make("claudeAgent");
const providerEntries = deriveProviderInstanceEntries([
  {
    instanceId: providerInstanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(fixture.capturedAt).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
  },
]);
const claudeProviderEntries = deriveProviderInstanceEntries([
  {
    instanceId: claudeProviderInstanceId,
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(fixture.capturedAt).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
  },
]);
const modelOptionsByInstance = new Map([
  [providerInstanceId, [{ slug: "gpt-6-luna", name: "GPT-6 Luna" }]],
]);
const claudeModelOptionsByInstance = new Map([
  [claudeProviderInstanceId, [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5" }]],
]);
const hiredTestRoster: ReadonlyArray<FactoryRosterSeat> = [
  { id: "junior-seat", name: "Junior 1", role: "Junior", provider: "", model: "" },
];
const fullTestRoster: ReadonlyArray<FactoryRosterSeat> = Array.from(
  { length: 40 },
  (_, index): FactoryRosterSeat => ({
    id: `full-seat-${index}`,
    name: `Seat ${index}`,
    role: "Junior",
    provider: "",
    model: "",
  }),
);

type RosterCall =
  | { readonly kind: "add"; readonly input: FactoryRosterAddInput }
  | { readonly kind: "remove"; readonly input: FactoryRosterRemoveInput };

function HiringHarness({ calls }: { readonly calls: Array<RosterCall> }) {
  const [roster, setRoster] = useState(hiredTestRoster);
  return (
    <TeamPanelView
      status={statusWith([])}
      roster={roster}
      rosterError={null}
      rosterPending={false}
      canAdd
      addPending={false}
      onAdd={async (input) => {
        calls.push({ kind: "add", input });
        setRoster((current) => [...current, { id: "added-seat", ...input }]);
        return { ok: true };
      }}
      canRemove
      removePending={false}
      onRemove={async (input) => {
        calls.push({ kind: "remove", input });
        setRoster((current) => current.filter((seat) => seat.id !== input.id));
        return { ok: true };
      }}
      environmentId={null}
      providerEntries={providerEntries}
      modelOptionsByInstance={modelOptionsByInstance}
    />
  );
}

function FullRosterRaceHarness() {
  const [roster, setRoster] = useState(hiredTestRoster);
  return (
    <TeamPanelView
      status={statusWith([])}
      roster={roster}
      rosterError={null}
      rosterPending={false}
      canAdd
      addPending={false}
      onAdd={async () => {
        setRoster(fullTestRoster);
        return { ok: false, reason: "failed", rosterReason: "full" };
      }}
      canRemove
      removePending={false}
      onRemove={async () => ({ ok: true })}
      environmentId={null}
      providerEntries={providerEntries}
      modelOptionsByInstance={modelOptionsByInstance}
    />
  );
}

const seatRow = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByRole("listitem", { name: `Seat ${name}` });

const view = (
  status: FactoryStatus,
  roster: ReadonlyArray<FactoryRosterSeat> | null = null,
  options: {
    readonly rosterError?: string | null;
    readonly providerEntries?: typeof providerEntries;
    readonly modelOptionsByInstance?: typeof modelOptionsByInstance;
    readonly canAdd?: boolean;
    readonly canRemove?: boolean;
    readonly onAdd?: (input: FactoryRosterAddInput) => Promise<FactoryRosterActionResult>;
    readonly onRemove?: (input: FactoryRosterRemoveInput) => Promise<FactoryRosterActionResult>;
  } = {},
) => (
  <TeamPanelView
    status={status}
    roster={roster}
    rosterError={options.rosterError ?? null}
    rosterPending={false}
    canAdd={options.canAdd ?? false}
    addPending={false}
    onAdd={options.onAdd ?? (async () => ({ ok: false, reason: "unavailable" }))}
    canRemove={options.canRemove ?? false}
    removePending={false}
    onRemove={options.onRemove ?? (async () => ({ ok: false, reason: "unavailable" }))}
    environmentId={null}
    providerEntries={options.providerEntries ?? providerEntries}
    modelOptionsByInstance={options.modelOptionsByInstance ?? modelOptionsByInstance}
  />
);

describe("Team panel", () => {
  it("adds a configured employee and removes a seat without touching its work", async () => {
    const calls: Array<RosterCall> = [];
    await using screen = await render(<HiringHarness calls={calls} />);

    await screen.getByRole("textbox", { name: "Seat name" }).fill("Senior 3");
    const providerLabel = screen.getByText("Provider and model").element();
    const providerPicker = screen
      .getByRole("button", { name: "Choose provider and model" })
      .element();
    expect(providerPicker.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      providerLabel.getBoundingClientRect().bottom,
    );
    const roleSelect = screen.getByRole("combobox", { name: "Role" }).element();
    if (!(roleSelect instanceof HTMLSelectElement)) throw new Error("expected a role select");
    await act(() => {
      roleSelect.value = "Senior";
      roleSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.getByRole("button", { name: "Choose provider and model" }).click();
    await screen.getByPlaceholder("Search models...").fill("GPT-6 Luna");
    await page.getByRole("option", { name: /GPT-6 Luna/ }).click();
    await screen.getByRole("button", { name: "Add employee" }).click();

    await expect.element(screen.getByRole("heading", { name: "Senior 3" })).toBeVisible();
    await expect.element(screen.getByText("Employee added to the roster.")).toBeVisible();
    const newSeat = seatRow(screen, "Senior 3");
    await expect.element(newSeat.getByText("Codex")).toBeVisible();
    await expect.element(newSeat.getByText("GPT-6 Luna")).toBeVisible();
    expect(calls[0]).toEqual({
      kind: "add",
      input: {
        name: "Senior 3",
        role: "Senior",
        provider: "codex",
        model: "gpt-6-luna",
      },
    });

    await screen.getByRole("button", { name: "Remove Junior 1" }).click();
    await expect
      .element(
        screen.getByText(
          "Remove Junior 1 from the roster? This does not delete or stop any threads, workers, or work.",
        ),
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "Confirm removal" }).click();

    await expect.element(screen.getByRole("heading", { name: "Junior 1" })).not.toBeInTheDocument();
    await expect.element(screen.getByText("Employee removed from the roster.")).toBeVisible();
    const nextSeatHeading = screen.getByRole("heading", { name: "Senior 3" }).element();
    await vi.waitFor(() => expect(document.activeElement).toBe(nextSeatHeading));
    expect(calls).toEqual([
      {
        kind: "add",
        input: {
          name: "Senior 3",
          role: "Senior",
          provider: "codex",
          model: "gpt-6-luna",
        },
      },
      { kind: "remove", input: { id: "junior-seat" } },
    ]);
  });

  it("puts the Foreman above the roster and offers a hiring action", async () => {
    await using screen = await render(view(statusWith([FOREMAN, SENIOR, TEAMMATE])));

    const roster = screen.getByRole("list").first();
    await expect
      .element(roster.getByRole("listitem").first().getByRole("heading", { name: "Foreman" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Add employee" })).toBeVisible();
  });

  it("joins a saved seat to live activity by seat name", async () => {
    const qa = agent({ key: "a-qa", title: "QA: inspect the ledger" });
    const roster: ReadonlyArray<FactoryRosterSeat> = [
      { id: "saved-qa-id", name: "Quality", role: "QA", provider: "codex", model: "gpt-6-luna" },
    ];
    const collected = statusWith(
      [qa],
      [
        seat("collected-seat-id", "Quality", {
          agentKey: "a-qa",
          crew: "codex",
          model: "gpt-6-luna",
        }),
      ],
    );
    await using screen = await render(view(collected, roster));

    const quality = seatRow(screen, "Quality");
    await expect.element(quality.getByText("Busy")).toBeVisible();
    await expect
      .element(quality.getByText(/synthetic-almanac \/ synthetic-worktree/))
      .toBeVisible();
  });

  it("labels a saved provider that is no longer configured", async () => {
    const roster: ReadonlyArray<FactoryRosterSeat> = [
      {
        id: "removed-provider-seat",
        name: "Former Claude seat",
        role: "Senior",
        provider: "removed-provider",
        model: "claude-opus-5-5",
      },
    ];
    await using screen = await render(view(statusWith([], []), roster));

    const formerSeat = seatRow(screen, "Former Claude seat");
    await expect.element(formerSeat.getByText("Provider not configured here")).toBeVisible();
    await expect.element(formerSeat.getByText("removed-provider")).not.toBeInTheDocument();
    await expect.element(formerSeat.getByText("claude-opus-5-5")).toBeVisible();
  });

  it("maps legacy Claude activity to its configured provider", async () => {
    await using screen = await render(
      view(statusWith([], seats), null, { providerEntries: claudeProviderEntries }),
    );

    await expect.element(seatRow(screen, "CTO").getByText("Claude")).toBeVisible();
  });

  it("labels saved Claude seats with the provider's model catalog name", async () => {
    const roster: ReadonlyArray<FactoryRosterSeat> = [
      {
        id: "saved-cto",
        name: "CTO",
        role: "CTO",
        provider: "claudeAgent",
        model: "claude-opus-5-5",
      },
    ];
    await using screen = await render(
      view(statusWith([], []), roster, {
        providerEntries: claudeProviderEntries,
        modelOptionsByInstance: claudeModelOptionsByInstance,
      }),
    );

    const cto = seatRow(screen, "CTO");
    await expect.element(cto.getByText("Claude")).toBeVisible();
    await expect.element(cto.getByText("Claude Opus 5.5")).toBeVisible();
  });

  it("explains when a concurrent hire filled the roster", async () => {
    await using screen = await render(
      view(statusWith([], []), hiredTestRoster, {
        canAdd: true,
        onAdd: async () => ({ ok: false, reason: "failed", rosterReason: "full" }),
      }),
    );

    await screen.getByRole("textbox", { name: "Seat name" }).fill("Senior 3");
    await screen.getByRole("button", { name: "Add employee" }).click();
    await expect
      .element(screen.getByText("The roster is full. Remove a seat to make room."))
      .toBeVisible();
  });

  it("keeps the concurrent-capacity error visible after refreshing a full roster", async () => {
    await using screen = await render(<FullRosterRaceHarness />);

    await screen.getByRole("textbox", { name: "Seat name" }).fill("Senior 3");
    await screen.getByRole("button", { name: "Add employee" }).click();
    await expect
      .element(screen.getByText("The roster is full. Remove a seat to make room."))
      .toBeVisible();
  });

  it("explains when a seat was removed by another session", async () => {
    await using screen = await render(
      view(statusWith([], []), hiredTestRoster, {
        canRemove: true,
        onRemove: async () => ({ ok: false, reason: "failed", rosterReason: "not-found" }),
      }),
    );

    await screen.getByRole("button", { name: "Remove Junior 1" }).click();
    await screen.getByRole("button", { name: "Confirm removal" }).click();
    await expect
      .element(screen.getByText("This seat is no longer in the roster. The roster was refreshed."))
      .toBeVisible();
  });

  it("explains why provider and model choices are empty", async () => {
    await using screen = await render(view(statusWith([], []), [], { providerEntries: [] }));

    await expect
      .element(
        screen.getByText(
          "No providers are configured here. Add one in Settings to choose a provider and model.",
        ),
      )
      .toBeVisible();
  });

  it("does not show an empty-roster state beside a roster read error", async () => {
    await using screen = await render(
      view(statusWith([], null), null, { rosterError: "unavailable" }),
    );

    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect
      .element(screen.getByText("No seats yet. Seats appear here once the team roster is saved."))
      .not.toBeInTheDocument();
  });

  it("keeps active work visible after its roster seat is removed", async () => {
    const senior = agent({ key: "a-senior-3", title: "Senior 3: finish the ledger" });
    const roster: ReadonlyArray<FactoryRosterSeat> = [
      { id: "saved-cto", name: "CTO", role: "CTO", provider: "claude", model: "Opus" },
    ];
    const collected = statusWith(
      [senior],
      [seat("senior-3", "Senior 3", { agentKey: "a-senior-3" })],
    );
    await using screen = await render(view(collected, roster));

    await expect.element(seatRow(screen, "Senior 3").getByText("Busy")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Remove Senior 3" }))
      .not.toBeInTheDocument();
  });

  it("fits narrow, tablet, and desktop panel widths without horizontal overflow", async () => {
    for (const width of [390, 768, 1440]) {
      const container = document.createElement("div");
      container.style.width = `${width}px`;
      container.style.maxWidth = `${width}px`;
      await using _screen = await render(view(statusWith([FOREMAN, SENIOR, TEAMMATE])), {
        container,
      });
      expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
    }
  });

  it("checklist 15: org chart lists every seat, held or idle", async () => {
    await using screen = await render(view(statusWith([FOREMAN, SENIOR, TEAMMATE])));
    for (const name of seats.map((entry) => entry.name)) {
      await expect.element(screen.getByRole("heading", { name, level: 3 })).toBeInTheDocument();
    }
    await expect.element(seatRow(screen, "Foreman").getByText("Busy").first()).toBeInTheDocument();
    await expect.element(seatRow(screen, "Senior 1").getByText("Busy")).toBeInTheDocument();
    await expect.element(seatRow(screen, "CTO").getByText("Idle")).toBeInTheDocument();
  });

  it("checklist 15: no collected seats is an empty state, not an error", async () => {
    await using screen = await render(view(statusWith([], null)));
    await expect
      .element(screen.getByText("No seats yet. Seats appear here once the team roster is saved."))
      .toBeInTheDocument();
  });

  it("shows a clear empty state for a saved roster with no seats", async () => {
    await using screen = await render(view(statusWith([], []), []));
    await expect
      .element(screen.getByText("No employees yet. Add the first seat below."))
      .toBeInTheDocument();
    expect(screen.container.textContent).not.toMatch(/could not be read|Not collected yet/);
  });

  it("checklist 16: each seat shows its crew, model, current job, and idle or busy", async () => {
    await using screen = await render(view(statusWith([FOREMAN, SENIOR, TEAMMATE])));

    const senior = seatRow(screen, "Senior 1");
    await expect.element(senior.getByText("Provider not configured here")).toBeInTheDocument();
    await expect.element(senior.getByText("grok-build-1")).toBeInTheDocument();
    await expect.element(senior.getByText(/synthetic-almanac \/ ledger-panel/)).toBeInTheDocument();

    // An idle seat keeps its home crew and model where the spec names them.
    const cto = seatRow(screen, "CTO");
    await expect.element(cto.getByText("Provider not configured here")).toBeInTheDocument();
    await expect.element(cto.getByText("Opus")).toBeInTheDocument();

    // A seat with no known crew or model says so instead of guessing.
    const design = seatRow(screen, "Design lead");
    await expect.element(design.getByText("Not set").first()).toBeInTheDocument();
  });

  it("checklist 17: teammates nest under their parent, and uncollected links say so", async () => {
    await using screen = await render(view(statusWith([FOREMAN, SENIOR, TEAMMATE])));
    await expect
      .element(seatRow(screen, "Foreman").getByText("Synthetic teammate"))
      .toBeInTheDocument();

    // A teammate whose parent was not collected is reported, never guessed.
    const orphan = agent({ key: "a-orphan", title: "Orphan teammate", parentKey: "a-missing" });
    await screen.rerender(view(statusWith([FOREMAN, TEAMMATE, orphan])));
    await expect.element(screen.getByText("Teammates and subagents")).toBeInTheDocument();
    await expect.element(screen.getByText("Not collected yet").first()).toBeInTheDocument();
  });
});
