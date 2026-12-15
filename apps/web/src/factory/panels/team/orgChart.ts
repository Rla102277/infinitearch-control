import {
  FactoryRosterRoles,
  type FactoryRosterRole,
  type FactoryRosterSeat,
} from "@t3tools/contracts";

import type { FactoryStatus } from "../../types";

/** A teammate or subagent shown under the worker it reports to. */
export interface TeamChild {
  readonly key: string;
  readonly title: string;
  readonly crew: string | null;
  readonly model: string | null;
  readonly state: string;
}

export interface TeamSeat {
  readonly id: string;
  readonly name: string;
  readonly role: FactoryRosterRole;
  readonly provider: string;
  readonly model: string;
  readonly busy: boolean;
  readonly editable: boolean;
  /** Who holds the seat: a teammate's title, or the worktree a dispatched worker sits in. */
  readonly holder: string | null;
  /** The job in hand, as project and worktree or branch. */
  readonly job: string | null;
  readonly note: string | null;
  readonly children: readonly TeamChild[];
}

export interface TeamChart {
  /** False when no seats have been collected at all. */
  readonly collected: boolean;
  readonly seats: readonly TeamSeat[];
  /** Parents that hold no seat but still have teammates under them. */
  readonly extraParents: ReadonlyArray<{
    readonly parent: TeamChild;
    readonly children: readonly TeamChild[];
  }>;
  /** True when a parent or child link could not be collected, so the page says so. */
  readonly parentChildMissing: boolean;
}

type Agent = FactoryStatus["agents"][number];
type LiveSeat = NonNullable<FactoryStatus["seats"]>[number];

const ROLE = {
  cto: FactoryRosterRoles[0],
  pm: FactoryRosterRoles[1],
  foreman: FactoryRosterRoles[2],
  security: FactoryRosterRoles[3],
  designLead: FactoryRosterRoles[4],
  qa: FactoryRosterRoles[5],
  reviewer: FactoryRosterRoles[6],
  integrator: FactoryRosterRoles[7],
  senior: FactoryRosterRoles[8],
  junior: FactoryRosterRoles[9],
} satisfies Readonly<Record<string, FactoryRosterRole>>;

const childOf = (agent: Agent): TeamChild => ({
  key: agent.key,
  title: agent.title,
  crew: agent.crew,
  model: agent.model ?? null,
  state: agent.state,
});

const jobOf = (place: { project: string | null; worktree: string | null }, branch?: string) => {
  const parts = [place.project, place.worktree ?? branch].filter(
    (part): part is string => part !== null && part !== "",
  );
  return parts.length === 0 ? null : parts.join(" / ");
};

const roleForLiveSeat = (seat: LiveSeat): FactoryRosterRole | null => {
  if (seat.id === "cto") return ROLE.cto;
  if (seat.id === "product-manager") return ROLE.pm;
  if (seat.id === "foreman") return ROLE.foreman;
  if (seat.id === "security-risk") return ROLE.security;
  if (seat.id === "design-lead") return ROLE.designLead;
  if (seat.id === "qa") return ROLE.qa;
  if (seat.id === "integrator") return ROLE.integrator;
  if (/^reviewer-[a-z]$/.test(seat.id)) return ROLE.reviewer;
  if (/^senior-\d{1,2}$/.test(seat.id)) return ROLE.senior;
  if (/^junior-\d{1,2}$/.test(seat.id)) return ROLE.junior;
  return null;
};

const liveSeatIdForRosterSeat = (seat: FactoryRosterSeat): string | null => {
  switch (seat.role) {
    case "CTO":
      return "cto";
    case "PM":
      return "product-manager";
    case "Foreman":
      return "foreman";
    case "Security":
      return "security-risk";
    case "Design lead":
      return "design-lead";
    case "QA":
      return "qa";
    case "Integrator":
      return "integrator";
    case "Reviewer": {
      const match = /^Reviewer ([A-Z])$/.exec(seat.name);
      return match === null ? null : `reviewer-${match[1]!.toLowerCase()}`;
    }
    case "Senior": {
      const match = /^Senior (\d{1,2})$/.exec(seat.name);
      return match === null ? null : `senior-${Number(match[1])}`;
    }
    case "Junior": {
      const match = /^Junior (\d{1,2})$/.exec(seat.name);
      return match === null ? null : `junior-${Number(match[1])}`;
    }
  }
};

const rosterFromLiveSeats = (seats: ReadonlyArray<LiveSeat>): ReadonlyArray<FactoryRosterSeat> =>
  seats.flatMap((seat) => {
    const role = roleForLiveSeat(seat);
    return role === null
      ? []
      : [
          {
            id: seat.id,
            name: seat.name,
            role,
            provider: seat.crew ?? "",
            model: seat.model ?? "",
          },
        ];
  });

/**
 * Joins the collected seats to the agents and workers that hold them, and nests teammates and
 * subagents under their parent. A link that was not collected is reported, never guessed.
 */
export const buildTeamChart = (
  status: FactoryStatus,
  roster?: ReadonlyArray<FactoryRosterSeat>,
): TeamChart => {
  const liveSeats = status.seats ?? [];
  if (status.seats === undefined && roster === undefined) {
    return { collected: false, seats: [], extraParents: [], parentChildMissing: false };
  }
  const rosterSeats = roster ?? rosterFromLiveSeats(liveSeats);

  const agentsByKey = new Map(status.agents.map((agent) => [agent.key, agent]));
  const workersByKey = new Map(status.workers.map((worker) => [worker.key, worker]));
  const seatAgentKeys = new Set(
    liveSeats.map((seat) => seat.agentKey).filter((key): key is string => key !== null),
  );

  const childrenOf = (key: string) =>
    status.agents
      .filter((agent) => agent.parentKey === key && !seatAgentKeys.has(agent.key))
      .map(childOf);

  const matchedLiveSeatIds = new Set<string>();
  const teamSeats = rosterSeats.map((seat): TeamSeat => {
    const liveSeat =
      liveSeats.find(
        (candidate) => !matchedLiveSeatIds.has(candidate.id) && candidate.id === seat.id,
      ) ??
      liveSeats.find(
        (candidate) => !matchedLiveSeatIds.has(candidate.id) && candidate.name === seat.name,
      ) ??
      (() => {
        const id = liveSeatIdForRosterSeat(seat);
        return id === null
          ? undefined
          : liveSeats.find(
              (candidate) => !matchedLiveSeatIds.has(candidate.id) && candidate.id === id,
            );
      })();
    if (liveSeat !== undefined) matchedLiveSeatIds.add(liveSeat.id);
    const agent =
      liveSeat?.agentKey === null || liveSeat?.agentKey === undefined
        ? undefined
        : agentsByKey.get(liveSeat.agentKey);
    const worker =
      liveSeat?.workerKey === null || liveSeat?.workerKey === undefined
        ? undefined
        : workersByKey.get(liveSeat.workerKey);
    const busy =
      liveSeat !== undefined && (liveSeat.agentKey !== null || liveSeat.workerKey !== null);
    const holder = agent?.title ?? null;
    const job = agent ? jobOf(agent) : worker ? jobOf(worker, worker.branch) : null;
    const note = agent?.lastAssistantMessage ?? worker?.lastMessage ?? null;
    const provider = busy ? (liveSeat?.crew ?? seat.provider) : seat.provider;
    const model = busy ? (liveSeat?.model ?? seat.model) : seat.model;
    return {
      id: seat.id,
      name: seat.name,
      role: seat.role,
      provider,
      model,
      busy,
      editable: roster !== undefined,
      holder,
      job,
      note,
      children: agent === undefined ? [] : childrenOf(agent.key),
    };
  });
  const runtimeOnlySeats = liveSeats.flatMap((liveSeat): ReadonlyArray<TeamSeat> => {
    if (
      matchedLiveSeatIds.has(liveSeat.id) ||
      (liveSeat.agentKey === null && liveSeat.workerKey === null)
    ) {
      return [];
    }
    const role = roleForLiveSeat(liveSeat);
    if (role === null) return [];
    const agent = liveSeat.agentKey === null ? undefined : agentsByKey.get(liveSeat.agentKey);
    const worker = liveSeat.workerKey === null ? undefined : workersByKey.get(liveSeat.workerKey);
    return [
      {
        id: liveSeat.id,
        name: liveSeat.name,
        role,
        provider: liveSeat.crew ?? "",
        model: liveSeat.model ?? "",
        busy: true,
        editable: false,
        holder: agent?.title ?? null,
        job: agent ? jobOf(agent) : worker ? jobOf(worker, worker.branch) : null,
        note: agent?.lastAssistantMessage ?? worker?.lastMessage ?? null,
        children: agent === undefined ? [] : childrenOf(agent.key),
      },
    ];
  });
  const orderedSeats = [...teamSeats, ...runtimeOnlySeats].toSorted((left, right) =>
    left.role === "Foreman"
      ? right.role === "Foreman"
        ? 0
        : -1
      : right.role === "Foreman"
        ? 1
        : 0,
  );

  // A parent that holds no seat still shows its teammates, so none is dropped.
  const nestedKeys = new Set(
    orderedSeats.flatMap((seat) => seat.children.map((child) => child.key)),
  );
  const extraParents = status.agents
    .filter(
      (agent) =>
        !seatAgentKeys.has(agent.key) &&
        !nestedKeys.has(agent.key) &&
        status.agents.some((other) => other.parentKey === agent.key),
    )
    .map((agent) => ({ parent: childOf(agent), children: childrenOf(agent.key) }));

  const parentChildMissing =
    !status.sources.agents.ok ||
    status.agents.some(
      (agent) => agent.parentKey !== undefined && !agentsByKey.has(agent.parentKey),
    );

  return { collected: true, seats: orderedSeats, extraParents, parentChildMissing };
};
