import {
  DEFAULT_SERVER_SETTINGS,
  FACTORY_ROSTER_MAX_SEATS,
  FactoryRosterRoles,
  ProviderInstanceId,
  type EnvironmentId,
  type FactoryRosterAddInput,
  type FactoryRosterRemoveInput,
  type FactoryRosterRole,
  type FactoryRosterSeat,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";

import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { cn } from "../../lib/utils";
import { useFactoryRoster } from "../roster";
import type { FactoryAction, FactoryRosterActionResult } from "../actions";
import { Section } from "../almanac/Section";
import { EmptyNote } from "./EmptyNote";
import { buildTeamChart, type TeamChild, type TeamSeat } from "./team/orgChart";
import { seatFor } from "./team/seatFor";
import type { PanelProps } from "./types";

const ACTION =
  "inline-flex min-h-11 cursor-pointer items-center justify-center px-3 text-sm underline decoration-arch-gold decoration-2 underline-offset-4 hover:text-arch-gold focus-visible:outline-2 focus-visible:outline-arch-gold disabled:cursor-not-allowed disabled:opacity-55";
const INPUT =
  "min-h-11 w-full border border-arch-forest/60 bg-transparent px-3 text-sm focus-visible:outline-2 focus-visible:outline-arch-gold";

export function TeamPanel({ status }: PanelProps) {
  const rosterState = useFactoryRoster();
  const environmentId = rosterState.environmentId;
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const clientSettings = useClientSettings();
  const providers =
    (environmentId === null ? undefined : providersByEnvironment.get(environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const settings = mergeEnvironmentSettings(
    environment?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
    clientSettings,
  );
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(settings, providers);

  return (
    <TeamPanelView
      status={status}
      roster={rosterState.roster}
      rosterError={rosterState.error}
      rosterPending={rosterState.isPending}
      canAdd={rosterState.add.available}
      addPending={rosterState.add.pending}
      onAdd={rosterState.add.run}
      canRemove={rosterState.remove.available}
      removePending={rosterState.remove.pending}
      onRemove={rosterState.remove.run}
      environmentId={environmentId}
      providerEntries={entries}
      modelOptionsByInstance={modelOptionsByInstance}
    />
  );
}

export interface TeamPanelViewProps {
  readonly status: PanelProps["status"];
  readonly roster: ReadonlyArray<FactoryRosterSeat> | null;
  readonly rosterError: string | null;
  readonly rosterPending: boolean;
  readonly canAdd: boolean;
  readonly addPending: boolean;
  readonly onAdd: FactoryAction<FactoryRosterAddInput, FactoryRosterActionResult>["run"];
  readonly canRemove: boolean;
  readonly removePending: boolean;
  readonly onRemove: FactoryAction<FactoryRosterRemoveInput, FactoryRosterActionResult>["run"];
  readonly environmentId: EnvironmentId | null;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReturnType<typeof getCustomModelOptionsByInstance>;
}

export function TeamPanelView({
  status,
  roster,
  rosterError,
  rosterPending,
  canAdd,
  addPending,
  onAdd,
  canRemove,
  removePending,
  onRemove,
  environmentId,
  providerEntries,
  modelOptionsByInstance,
}: TeamPanelViewProps) {
  const gt = useGT();
  const chart = buildTeamChart(status, roster ?? undefined);
  const [name, setName] = useState("");
  const [role, setRole] = useState<FactoryRosterRole>("Junior");
  const [provider, setProvider] = useState<ProviderInstanceId | null>(null);
  const [model, setModel] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<
    "blank-name" | "unavailable" | "failed" | "full" | "not-found" | null
  >(null);
  const [actionNotice, setActionNotice] = useState<"added" | "removed" | null>(null);
  const seatHeadingRefs = useRef(new Map<string, HTMLHeadingElement>());
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const addHeadingRef = useRef<HTMLHeadingElement>(null);

  const registerSeatHeading = (id: string, node: HTMLHeadingElement | null) => {
    if (node === null) seatHeadingRefs.current.delete(id);
    else seatHeadingRefs.current.set(id, node);
  };

  const addSeat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canAdd || roster === null) return;
    const seatName = name.trim();
    if (seatName === "") {
      setActionError("blank-name");
      setActionNotice(null);
      return;
    }
    setActionError(null);
    setActionNotice(null);
    const result = await onAdd({
      name: seatName,
      role,
      provider: provider ?? "",
      model,
    });
    if (result.ok) {
      setName("");
      setProvider(null);
      setModel("");
      setActionNotice("added");
      return;
    }
    setActionError(
      result.reason === "unavailable"
        ? "unavailable"
        : result.rosterReason === "full"
          ? "full"
          : "failed",
    );
  };

  const removeSeat = async (id: string) => {
    const index = roster?.findIndex((seat) => seat.id === id) ?? -1;
    const nextSeat =
      index < 0 || roster === null ? undefined : (roster[index + 1] ?? roster[index - 1]);
    setActionError(null);
    setActionNotice(null);
    const result = await onRemove({ id });
    if (result.ok) {
      setConfirmingId(null);
      setActionNotice("removed");
      window.requestAnimationFrame(() => {
        const nextHeading =
          nextSeat === undefined ? undefined : seatHeadingRefs.current.get(nextSeat.id);
        if (nextHeading !== undefined) nextHeading.focus();
        else if (addButtonRef.current !== null && !addButtonRef.current.disabled)
          addButtonRef.current.focus();
        else addHeadingRef.current?.focus();
      });
      return;
    }
    setActionError(
      result.reason === "unavailable"
        ? "unavailable"
        : result.rosterReason === "not-found"
          ? "not-found"
          : "failed",
    );
  };

  const foremanId = roster === null ? undefined : seatFor("Foreman", roster)[0]?.id;
  const foreman =
    chart.seats.find((seat) => seat.id === foremanId) ??
    chart.seats.find((seat) => seat.role === "Foreman");
  const reports = chart.seats.filter((seat) => seat !== foreman);
  const canEdit = roster !== null;
  const rosterFull = roster !== null && roster.length >= FACTORY_ROSTER_MAX_SEATS;

  return (
    <Section id="team" label={<T>Team</T>}>
      {rosterPending ? (
        <p className="mt-2 text-sm text-arch-forest/65" role="status">
          <T>Reading the saved roster</T>
        </p>
      ) : null}
      {rosterError !== null ? (
        <p className="mt-2 text-sm text-arch-red" role="alert">
          <T>The saved roster could not be read. Reload the page to try again.</T>
        </p>
      ) : null}
      {!chart.collected ? (
        rosterError === null ? (
          <EmptyNote>
            <T>No seats yet. Seats appear here once the team roster is saved.</T>
          </EmptyNote>
        ) : null
      ) : (
        <>
          {chart.seats.length === 0 && chart.extraParents.length === 0 ? (
            <EmptyNote>
              <T>No employees yet. Add the first seat below.</T>
            </EmptyNote>
          ) : null}
          <ul className="mt-1" role="list" aria-label={gt`Team org chart`}>
            {foreman ? (
              <SeatRow
                key={foreman.id}
                seat={foreman}
                headingRef={(node) => registerSeatHeading(foreman.id, node)}
                providerEntries={providerEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                rosterReady={canEdit}
                canRemove={canRemove}
                removePending={removePending}
                confirming={confirmingId === foreman.id}
                onAskRemove={() => setConfirmingId(foreman.id)}
                onCancelRemove={() => setConfirmingId(null)}
                onConfirmRemove={() => void removeSeat(foreman.id)}
              >
                {reports.length > 0 ? (
                  <ul
                    className="mt-1 ml-3 border-l-2 border-arch-gold pl-4"
                    role="list"
                    aria-label={gt`Reports to ${{ name: foreman.name }}`}
                  >
                    {reports.map((seat) => (
                      <SeatRow
                        key={seat.id}
                        seat={seat}
                        headingRef={(node) => registerSeatHeading(seat.id, node)}
                        providerEntries={providerEntries}
                        modelOptionsByInstance={modelOptionsByInstance}
                        report
                        rosterReady={canEdit}
                        canRemove={canRemove}
                        removePending={removePending}
                        confirming={confirmingId === seat.id}
                        onAskRemove={() => setConfirmingId(seat.id)}
                        onCancelRemove={() => setConfirmingId(null)}
                        onConfirmRemove={() => void removeSeat(seat.id)}
                      />
                    ))}
                  </ul>
                ) : null}
              </SeatRow>
            ) : (
              reports.map((seat) => (
                <SeatRow
                  key={seat.id}
                  seat={seat}
                  headingRef={(node) => registerSeatHeading(seat.id, node)}
                  providerEntries={providerEntries}
                  modelOptionsByInstance={modelOptionsByInstance}
                  rosterReady={canEdit}
                  canRemove={canRemove}
                  removePending={removePending}
                  confirming={confirmingId === seat.id}
                  onAskRemove={() => setConfirmingId(seat.id)}
                  onCancelRemove={() => setConfirmingId(null)}
                  onConfirmRemove={() => void removeSeat(seat.id)}
                />
              ))
            )}
            {chart.extraParents.map(({ parent, children }) => (
              <li key={parent.key} className="border-b border-arch-forest/25 py-3 last:border-b-0">
                <ParentHead title={parent.title} />
                <ChildList items={children} />
              </li>
            ))}
          </ul>
          {chart.parentChildMissing ? (
            <p className="mt-3 text-sm text-arch-forest/75">
              <span className="arch-label">
                <T>Teammates and subagents</T>
              </span>{" "}
              <T>Not collected yet</T>
            </p>
          ) : null}
        </>
      )}
      <form className="mt-4 border-t border-arch-forest/25 pt-4" onSubmit={addSeat}>
        <h3 ref={addHeadingRef} tabIndex={-1} className="arch-label text-base font-medium">
          <T>Add an employee</T>
        </h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="arch-label text-arch-forest/75">
              <T>Seat name</T>
            </span>
            <input
              className={cn(INPUT, "mt-1")}
              type="text"
              name="seatName"
              value={name}
              onChange={(event) => {
                setName(event.currentTarget.value);
                setActionError(null);
                setActionNotice(null);
              }}
              maxLength={60}
              required
              autoComplete="off"
              disabled={!canAdd || !canEdit || addPending}
            />
          </label>
          <label className="block text-sm">
            <span className="arch-label text-arch-forest/75">
              <T>Role</T>
            </span>
            <select
              className={cn(INPUT, "mt-1 bg-arch-cream text-arch-forest")}
              name="role"
              value={role}
              disabled={!canAdd || !canEdit || addPending}
              onChange={(event) => {
                const next = FactoryRosterRoles.find(
                  (option) => option === event.currentTarget.value,
                );
                if (next !== undefined) setRole(next);
                setActionError(null);
                setActionNotice(null);
              }}
            >
              {FactoryRosterRoles.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <div className="arch-label text-sm text-arch-forest/75">
              <T>Provider and model</T>
            </div>
            {providerEntries.length === 0 ? (
              <div className="mt-1">
                <p className="flex min-h-11 items-center text-sm text-arch-forest/65">
                  <T>Not set</T>
                </p>
                <p className="text-sm text-arch-forest/75">
                  <T>
                    No providers are configured here. Add one in Settings to choose a provider and
                    model.
                  </T>
                </p>
              </div>
            ) : !canAdd ? (
              <p className="mt-1 flex min-h-11 items-center text-sm text-arch-forest/65">
                <T>Not set</T>
              </p>
            ) : (
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={
                  provider ??
                  providerEntries[0]?.instanceId ??
                  NO_PROVIDER_MODEL_SELECTION.instanceId
                }
                model={model}
                lockedProvider={null}
                instanceEntries={providerEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                triggerLabel={
                  provider === null
                    ? gt`Choose provider and model`
                    : `${providerEntries.find((entry) => entry.instanceId === provider)?.displayName ?? provider} · ${modelOptionsByInstance.get(provider)?.find((option) => option.slug === model)?.name ?? model}`
                }
                triggerAriaLabel={gt`Choose provider and model`}
                triggerClassName="mt-1 min-h-11 max-w-full border border-arch-forest/60 bg-transparent px-3 text-left focus-visible:outline-2 focus-visible:outline-arch-gold"
                disabled={!canAdd}
                onInstanceModelChange={(instanceId, selectedModel) => {
                  setProvider(instanceId);
                  setModel(selectedModel);
                  setActionError(null);
                  setActionNotice(null);
                }}
              />
            )}
          </div>
        </div>
        {actionError === "blank-name" ? (
          <p className="mt-3 text-sm text-arch-red" role="alert">
            <T>Enter a seat name.</T>
          </p>
        ) : actionError === "unavailable" ? (
          <p className="mt-3 text-sm text-arch-red" role="alert">
            <T>Roster editing is unavailable for this connection.</T>
          </p>
        ) : actionError === "full" ? (
          <p className="mt-3 text-sm text-arch-red" role="alert">
            <T>The roster is full. Remove a seat to make room.</T>
          </p>
        ) : actionError === "not-found" ? (
          <p className="mt-3 text-sm text-arch-red" role="alert">
            <T>This seat is no longer in the roster. The roster was refreshed.</T>
          </p>
        ) : actionError === "failed" ? (
          <p className="mt-3 text-sm text-arch-red" role="alert">
            <T>Could not save this roster change. Try again.</T>
          </p>
        ) : null}
        {actionNotice === "added" ? (
          <p className="mt-3 text-sm text-arch-forest/75" role="status" aria-live="polite">
            <T>Employee added to the roster.</T>
          </p>
        ) : actionNotice === "removed" ? (
          <p className="mt-3 text-sm text-arch-forest/75" role="status" aria-live="polite">
            <T>Employee removed from the roster.</T>
          </p>
        ) : null}
        {rosterFull && actionError !== "full" ? (
          <p className="mt-3 text-sm text-arch-forest/75" role="status">
            <T>
              The roster has <Var>{FACTORY_ROSTER_MAX_SEATS}</Var> seats. Remove a seat to make
              room.
            </T>
          </p>
        ) : null}
        <button
          type="submit"
          className={cn(ACTION, "mt-3 border border-arch-forest/60")}
          ref={addButtonRef}
          disabled={!canAdd || !canEdit || addPending || rosterFull}
        >
          {addPending ? <T>Adding employee…</T> : <T>Add employee</T>}
        </button>
      </form>
    </Section>
  );
}

function SeatRow({
  seat,
  headingRef,
  providerEntries,
  modelOptionsByInstance,
  report = false,
  rosterReady,
  canRemove,
  removePending,
  confirming,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
  children,
}: {
  readonly seat: TeamSeat;
  readonly headingRef: (node: HTMLHeadingElement | null) => void;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReturnType<typeof getCustomModelOptionsByInstance>;
  readonly report?: boolean;
  readonly rosterReady: boolean;
  readonly canRemove: boolean;
  readonly removePending: boolean;
  readonly confirming: boolean;
  readonly onAskRemove: () => void;
  readonly onCancelRemove: () => void;
  readonly onConfirmRemove: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const now = [seat.holder, seat.job].filter((part) => part !== null && part !== "").join(" · ");
  const providerEntry =
    providerEntries.find((entry) => entry.instanceId === seat.provider) ??
    (seat.provider === "claude"
      ? providerEntries.find((entry) => entry.driverKind === "claudeAgent")
      : undefined);
  const modelLabel =
    (providerEntry === undefined
      ? undefined
      : modelOptionsByInstance
          .get(providerEntry.instanceId)
          ?.find((option) => option.slug === seat.model)?.name) ?? seat.model;
  return (
    <li
      aria-label={gt`Seat ${{ name: seat.name }}`}
      className={cn(
        "border-b border-arch-forest/25 py-3 last:border-b-0",
        report &&
          "relative before:absolute before:-left-4 before:top-5 before:w-3 before:border-t-2 before:border-arch-gold",
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="arch-label break-words text-base font-medium"
          >
            {seat.name}
          </h3>
          <p className="arch-label text-xs text-arch-forest/65">{seat.role}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span
            className={cn(
              "arch-label text-xs",
              seat.busy ? "text-arch-gold" : "text-arch-forest/75",
            )}
          >
            {seat.busy ? <T>Busy</T> : <T>Idle</T>}
          </span>
          {rosterReady && seat.editable ? (
            <button
              type="button"
              className={ACTION}
              disabled={!canRemove || removePending}
              onClick={onAskRemove}
            >
              <T>
                Remove <Var>{seat.name}</Var>
              </T>
            </button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 break-words text-sm">
        <span className="arch-label text-arch-forest/75">
          <T>Provider</T>
        </span>{" "}
        <span>
          {seat.provider === "" ? (
            <T>Not set</T>
          ) : providerEntry === undefined ? (
            <T>Provider not configured here</T>
          ) : (
            providerEntry.displayName
          )}
        </span>
        <span className="mx-2 text-arch-forest/40">·</span>
        <span className="arch-label text-arch-forest/75">
          <T>Model</T>
        </span>{" "}
        <span>{modelLabel === "" ? <T>Not set</T> : modelLabel}</span>
      </p>
      {seat.busy ? (
        <p className="mt-1 break-words text-sm text-arch-forest/75">
          {now === "" ? <T>Not collected yet</T> : now}
        </p>
      ) : null}
      {seat.note !== null ? (
        <p className="mt-1 break-words text-sm italic text-arch-forest/75">{seat.note}</p>
      ) : null}
      <ChildList items={seat.children} />
      {confirming ? (
        <div className="mt-3 border-t border-arch-forest/20 pt-3">
          <p className="text-sm">
            <T>
              Remove <Var>{seat.name}</Var> from the roster? This does not delete or stop any
              threads, workers, or work.
            </T>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className={cn(ACTION, "border border-arch-red/65 text-arch-red")}
              disabled={!canRemove || removePending}
              onClick={onConfirmRemove}
            >
              {removePending ? <T>Removing employee…</T> : <T>Confirm removal</T>}
            </button>
            <button
              type="button"
              className={ACTION}
              disabled={removePending}
              onClick={onCancelRemove}
            >
              <T>Cancel</T>
            </button>
          </div>
        </div>
      ) : null}
      {children}
    </li>
  );
}

function ParentHead({ title }: { readonly title: string }) {
  return <h3 className="arch-label break-words text-base font-medium">{title}</h3>;
}

function ChildList({ items }: { readonly items: readonly TeamChild[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 border-l-2 border-arch-gold pl-3" role="list">
      {items.map((child) => (
        <li key={child.key} className="break-words text-sm">
          <span className="font-medium">{child.title}</span>
          {child.crew !== null || child.model !== null ? (
            <span className="ml-2 text-arch-forest/75">
              {[child.crew, child.model].filter((part) => part !== null).join(" · ")}
            </span>
          ) : null}
          <span className="arch-label ml-2 text-xs text-arch-forest/75">{child.state}</span>
        </li>
      ))}
    </ul>
  );
}
