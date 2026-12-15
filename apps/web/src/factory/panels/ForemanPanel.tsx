import { AuthOrchestrationOperateScope, type FactoryForemanThread } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import {
  useProjects,
  useThreadVisibleTurnItems,
  useVisibleThreadShells,
} from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { popOutThread } from "../../threadPopoutActions";
import {
  type FactoryAction,
  type ForemanSendInput,
  useForemanSendAction,
  useSaveForemanThreadAction,
} from "../actions";
import { Section } from "../almanac/Section";
import type { FactoryStatus } from "../types";
import type { ForemanSendResult } from "./foreman/send";
import {
  type ForemanCandidates,
  foremanCandidates,
  type ForemanPick,
  type ForemanThreadRow,
  type ForemanThreadState,
  latestAssistantReply,
} from "./foreman/threads";
import { useForemanPick } from "./foreman/useForemanPick";
import type { PanelProps } from "./types";

type FactoryProject = FactoryStatus["projects"][number];

// Before foreman threads lived in this app, the page kept an Orca chat key here. It names nothing now.
const legacyStorageKey = (project: string) =>
  `infinitearch.factory.foreman.${encodeURIComponent(project)}`;

const threadValue = ({
  environmentId,
  threadId,
}: {
  readonly environmentId: string;
  readonly threadId: string;
}) => `${environmentId}/${threadId}`;

function StateLabel({ state }: { readonly state: ForemanThreadState }) {
  switch (state) {
    case "working":
      return <T>Working</T>;
    case "waiting":
      return <T>Waiting</T>;
    case "done":
      return <T>Done</T>;
    case "errored":
      return <T>Errored</T>;
    case "offline":
      return <T>Offline</T>;
  }
}

interface ForemanEntryViewProps {
  readonly project: FactoryProject;
  readonly candidates: ForemanCandidates;
  readonly pick: ForemanPick;
  readonly reply: { readonly text: string; readonly at: number } | null;
  readonly now: number;
  readonly canPick: boolean;
  readonly onPick: (thread: FactoryForemanThread | null) => void;
  readonly onPopOut: () => void;
  readonly send: FactoryAction<ForemanSendInput, ForemanSendResult>;
}

/** What the picked thread is, shown for one project. It reads no state of its own. */
export function ForemanEntryView({
  project,
  candidates,
  pick,
  reply,
  now,
  canPick,
  onPick,
  onPopOut,
  send,
}: ForemanEntryViewProps) {
  const m = useMessages();
  const gt = useGT();
  const labelId = useId();
  const projectHeadingId = useId();
  const row = pick.kind === "ready" || pick.kind === "archived" ? pick.row : null;
  const selectedValue = pick.kind === "none" ? "" : threadValue(pick.thread);
  const selectedRow = candidates.rows.find((candidate) => threadValue(candidate) === selectedValue);
  const choose = (value: string | null) => {
    const next = candidates.rows.find((candidate) => threadValue(candidate) === value);
    if (next !== undefined) {
      onPick({ environmentId: next.environmentId, threadId: next.threadId });
    }
  };
  const openable = pick.kind === "ready";

  return (
    <article className="min-w-0 border-t border-arch-forest/25 pt-4">
      <h3 id={projectHeadingId} className="font-arch-display text-2xl font-semibold text-balance">
        <span translate="no">{project.name}</span>
      </h3>
      <div className="mt-3 grid gap-5 sm:grid-cols-2 sm:gap-8">
        <div className="min-w-0">
          <span id={labelId} className="arch-label text-xs font-medium text-arch-gold">
            <T>Foreman thread</T>
          </span>
          <Select
            value={selectedValue}
            disabled={!canPick || (candidates.rows.length === 0 && pick.kind === "none")}
            onValueChange={choose}
          >
            <SelectTrigger
              aria-labelledby={`${labelId} ${projectHeadingId}`}
              className="mt-1 min-h-11"
            >
              <SelectValue>
                {row !== null ? (
                  <span translate="no">{row.title}</span>
                ) : selectedRow !== undefined ? (
                  <span translate="no">{selectedRow.title}</span>
                ) : pick.kind === "none" ? (
                  gt`Choose a thread`
                ) : (
                  gt`Choose another thread`
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {candidates.scope === "all" ? (
                <SelectGroup>
                  <SelectGroupLabel>
                    <T>All threads</T>
                  </SelectGroupLabel>
                  {candidates.rows.map((candidate) => (
                    <CandidateItem key={threadValue(candidate)} candidate={candidate} now={now} />
                  ))}
                </SelectGroup>
              ) : (
                candidates.rows.map((candidate) => (
                  <CandidateItem key={threadValue(candidate)} candidate={candidate} now={now} />
                ))
              )}
            </SelectPopup>
          </Select>
          {pick.kind === "ready" ? (
            <p className="mt-1 truncate text-xs text-arch-forest/75" translate="no">
              {pick.row.projectName} · {pick.row.environmentLabel}
            </p>
          ) : null}
          <PickNotice pick={pick} candidates={candidates} />
          {pick.kind === "ready" ? (
            <div className="mt-4 border-l-2 border-arch-gold pl-3">
              <p className="arch-label text-xs font-medium text-arch-gold">
                <T>Latest reply</T>
              </p>
              {reply === null ? (
                <p className="mt-1 text-sm text-arch-forest/75">
                  <T>No reply yet</T>
                </p>
              ) : (
                <>
                  <p className="mt-1 line-clamp-6 wrap-break-word whitespace-pre-wrap text-sm">
                    {reply.text}
                  </p>
                  <p className="mt-2 text-xs text-arch-forest/75">
                    <time dateTime={new Date(reply.at).toISOString()}>
                      {formatRelativeTimeLabel(new Date(reply.at).toISOString(), now, m)}
                    </time>
                  </p>
                </>
              )}
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          <p className="arch-label text-xs font-medium text-arch-gold">
            <T>State</T>
          </p>
          <p className="mt-1 inline-flex min-h-8 items-center border border-arch-gold px-2 text-sm">
            {pick.kind === "ready" ? (
              <StateLabel state={pick.row.state} />
            ) : pick.kind === "archived" ? (
              <T>Archived</T>
            ) : pick.kind === "gone" ? (
              <T>Gone</T>
            ) : (
              <T>No thread</T>
            )}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {pick.kind === "ready" ? (
              <Button
                variant="outline"
                size="sm-touch"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={{
                      environmentId: pick.thread.environmentId,
                      threadId: pick.thread.threadId,
                    }}
                  />
                }
              >
                <T>Open thread</T>
              </Button>
            ) : (
              <DisabledButton label={<T>Open thread</T>} />
            )}
            <Button
              type="button"
              variant="outline"
              size="sm-touch"
              disabled={!openable}
              onClick={onPopOut}
            >
              <T>Open in new window</T>
            </Button>
          </div>
          {!openable ? (
            <p className="mt-2 text-xs text-arch-forest/75">
              {pick.kind === "none" ? (
                <T>Pick a thread to open it.</T>
              ) : pick.kind === "loading" ? (
                <T>Reading threads…</T>
              ) : (
                <T>This thread cannot be opened. Pick another.</T>
              )}
            </p>
          ) : null}
        </div>
      </div>
      <MessageComposer
        project={project.key}
        pick={pick}
        available={send.available}
        pending={send.pending}
        run={send.run}
      />
    </article>
  );
}

function CandidateItem({
  candidate,
  now,
}: {
  readonly candidate: ForemanThreadRow;
  readonly now: number;
}) {
  const m = useMessages();
  return (
    <SelectItem value={threadValue(candidate)}>
      <span className="grid min-w-0">
        <span className="truncate" translate="no">
          {candidate.title}
        </span>
        <span className="truncate text-xs text-muted-foreground" translate="no">
          {candidate.projectName} · {candidate.environmentLabel} · {candidate.provider} ·{" "}
          {candidate.model} ·{" "}
          {formatRelativeTimeLabel(new Date(candidate.updatedAt).toISOString(), now, m)}
        </span>
      </span>
    </SelectItem>
  );
}

function PickNotice({
  pick,
  candidates,
}: {
  readonly pick: ForemanPick;
  readonly candidates: ForemanCandidates;
}) {
  if (pick.kind === "none") {
    return (
      <p className="mt-2 text-sm text-arch-forest/75">
        {candidates.rows.length === 0 ? (
          <T>This app has no threads to pick yet. Start one, then pick it here.</T>
        ) : candidates.scope === "all" ? (
          <T>
            No Foreman thread is picked. No app project matches this one, so every thread you can
            operate is listed under All threads.
          </T>
        ) : (
          <T>No Foreman thread is picked. Choose one above.</T>
        )}
      </p>
    );
  }
  if (pick.kind === "gone") {
    return (
      <p role="status" className="mt-2 text-sm text-arch-gold">
        <T>The picked thread was deleted or is gone. Choose another one above.</T>
      </p>
    );
  }
  if (pick.kind === "archived") {
    return (
      <p role="status" className="mt-2 text-sm text-arch-gold">
        <T>The picked thread is archived. Choose another one above.</T>
      </p>
    );
  }
  return null;
}

function DisabledButton({ label }: { readonly label: ReactNode }) {
  return (
    <Button type="button" variant="outline" size="sm-touch" disabled>
      {label}
    </Button>
  );
}

function MessageComposer({
  project,
  pick,
  available,
  pending,
  run,
}: {
  readonly project: string;
  readonly pick: ForemanPick;
  readonly available: boolean;
  readonly pending: boolean;
  readonly run: FactoryAction<ForemanSendInput, ForemanSendResult>["run"];
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [steer, setSteer] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<"sent" | "failed" | "invalid" | null>(null);
  const textId = useId();
  const steerId = useId();
  const steerLabelId = useId();
  const canSend = pick.kind === "ready";
  const working = pick.kind === "ready" && pick.row.state === "working";
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = text.trim();
    if (!available || pending || sending || !canSend || message === "") return;
    setSending(true);
    const result = await run({
      project,
      text: message,
      ...(steer && working ? { steer: true } : {}),
    }).catch(() => ({ ok: false as const, reason: "failed" as const }));
    setSending(false);
    if (result.ok) {
      setText("");
      setFeedback("sent");
    } else {
      setFeedback(result.reason === "invalid-text" ? "invalid" : "failed");
    }
  };

  return (
    <form
      className="mt-5 border-t border-arch-forest/25 pt-4"
      onSubmit={(event) => void send(event)}
    >
      <label
        id={textId}
        htmlFor={`${textId}-input`}
        className="arch-label text-xs font-medium text-arch-gold"
      >
        <T>Message the Foreman</T>
      </label>
      <Textarea
        id={`${textId}-input`}
        aria-labelledby={textId}
        name="message"
        autoComplete="off"
        className="mt-2"
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value);
          setFeedback(null);
        }}
        placeholder={gt`Write a message…`}
      />
      <div className="mt-2 flex min-h-11 flex-wrap items-center gap-3">
        <Switch
          id={steerId}
          aria-labelledby={steerLabelId}
          checked={steer && working}
          disabled={!working}
          onCheckedChange={setSteer}
        />
        <label id={steerLabelId} htmlFor={steerId} className="min-h-11 cursor-pointer py-2 text-sm">
          <T>Steer the running turn</T>
        </label>
        <Button
          type="submit"
          variant="outline"
          size="sm-touch"
          disabled={!available || pending || sending || !canSend || text.trim() === ""}
        >
          {pending || sending ? <T>Sending…</T> : <T>Send message</T>}
        </Button>
      </div>
      {!working ? (
        <p className="mt-1 text-xs text-arch-forest/75">
          <T>
            Steering is only possible while the Foreman is working. Otherwise the message is its
            next turn.
          </T>
        </p>
      ) : steer ? (
        <p className="mt-1 text-xs text-arch-forest/75">
          <T>
            Steer asks the running turn to take the message now. If the provider cannot, it waits
            its turn.
          </T>
        </p>
      ) : (
        <p className="mt-1 text-xs text-arch-forest/75">
          <T>The message waits for the running turn to finish.</T>
        </p>
      )}
      {!canSend ? (
        <p className="mt-1 text-sm text-arch-forest/75">
          <T>Pick a Foreman thread to send it a message.</T>
        </p>
      ) : !available ? (
        <p className="mt-1 text-sm text-arch-forest/75">
          <T>This connection cannot send messages.</T>
        </p>
      ) : feedback === "invalid" ? (
        <p role="status" className="mt-1 text-sm text-arch-gold">
          <T>A message needs some text, no NUL characters, and at most 4000 characters.</T>
        </p>
      ) : feedback === "failed" ? (
        <p role="status" className="mt-1 text-sm text-arch-gold">
          <T>The message could not be sent. Try again.</T>
        </p>
      ) : feedback === "sent" ? (
        <p role="status" className="mt-1 text-sm">
          <T>Message sent.</T>
        </p>
      ) : null}
    </form>
  );
}

function ForemanEntry({
  project,
  now,
  save,
  send,
}: {
  readonly project: FactoryProject;
  readonly now: number;
  readonly save: FactoryAction<{
    readonly project: string;
    readonly thread: FactoryForemanThread | null;
  }>;
  readonly send: FactoryAction<ForemanSendInput, ForemanSendResult>;
}) {
  const m = useMessages();
  const shells = useVisibleThreadShells();
  const appProjects = useProjects();
  const environments = useEnvironmentIdentities();
  const operable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const { pick, ref } = useForemanPick(project.key);
  const items = useThreadVisibleTurnItems(pick.kind === "ready" ? ref : null);
  const reply = pick.kind === "ready" ? latestAssistantReply(items) : null;
  const candidates = foremanCandidates(shells, appProjects, project, {
    operable,
    environmentLabel: (environmentId) =>
      environments.find((environment) => environment.environmentId === environmentId)?.label ?? "",
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes an Orca-era choice from browser storage
  useEffect(() => {
    try {
      localStorage.removeItem(legacyStorageKey(project.key));
    } catch {
      // Browser storage may be unavailable; the old key then stays unread.
    }
  }, [project.key]);

  return (
    <ForemanEntryView
      project={project}
      candidates={candidates}
      pick={pick}
      reply={reply}
      now={now}
      canPick={save.available && !save.pending}
      onPick={(thread) => void save.run({ project: project.key, thread })}
      onPopOut={() => {
        if (ref !== null) popOutThread(ref, m);
      }}
      send={{
        ...send,
        // The thread's own environment decides, not the Mac the factory page reads.
        available:
          send.available && pick.kind === "ready" && operable.has(pick.thread.environmentId),
      }}
    />
  );
}

export function ForemanPanel({ status, now }: PanelProps) {
  const send = useForemanSendAction();
  const save = useSaveForemanThreadAction();
  return (
    <Section id="foreman" label={<T>Foreman</T>}>
      {status.projects.length === 0 ? (
        <div className="mt-4">
          <p className="text-sm text-arch-forest/75">
            <T>No projects are listed yet.</T>
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {status.projects.map((project) => (
            <ForemanEntry key={project.key} project={project} now={now} save={save} send={send} />
          ))}
        </div>
      )}
    </Section>
  );
}
