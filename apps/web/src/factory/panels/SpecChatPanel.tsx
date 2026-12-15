import { T, useGT } from "gt-react";
import { type ComponentType, type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import {
  type FactoryAction,
  type ForemanSendInput,
  useForemanSendAction,
  useSaveSpecAction,
} from "../actions";
import { Section } from "../almanac/Section";
import { isForemanMessage, type ForemanSendResult } from "./foreman/send";
import type { ForemanPick } from "./foreman/threads";
import { ForemanPickGate } from "./foreman/useForemanPick";
import { isNotRead } from "../emptyStatus";
import {
  EMPTY_SPEC_DRAFT,
  formatSpecDraft,
  loadSpecDraft,
  saveSpecDraft,
  type SpecDraft,
} from "./spec/specDraft";
import { EmptyNote } from "./EmptyNote";
import type { PanelProps } from "./types";

export const SEND_PREFIX = "Plan it, don't build until I say build.";

function updateDraftField(
  project: string,
  draft: SpecDraft,
  field: keyof SpecDraft,
  value: string,
): SpecDraft {
  const next = { ...draft, [field]: value };
  saveSpecDraft(project, next);
  return next;
}

type SaveInput = { readonly project: string; readonly text: string };

export function SpecChatPanel({ status }: PanelProps) {
  return (
    <SpecChatView
      status={status}
      saveAction={useSaveSpecAction()}
      sendAction={useForemanSendAction()}
      PickGate={ForemanPickGate}
    />
  );
}

export function SpecChatView({
  status,
  saveAction,
  sendAction,
  PickGate,
}: {
  readonly status: PanelProps["status"];
  readonly saveAction: FactoryAction<SaveInput>;
  readonly sendAction: FactoryAction<ForemanSendInput, ForemanSendResult>;
  /** What the project's Foreman thread is now, so the confirmation can name it. */
  readonly PickGate: ComponentType<{
    readonly project: string;
    readonly children: (pick: ForemanPick) => ReactNode;
  }>;
}) {
  const gt = useGT();
  const projects = status.projects;
  const [project, setProject] = useState(projects[0]?.key ?? "");
  const [draft, setDraft] = useState(() => loadSpecDraft(projects[0]?.key ?? ""));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const message = `${SEND_PREFIX}\n\n${formatSpecDraft(draft)}`;
  const messageFits = isForemanMessage(message);

  const selectProject = (nextProject: string) => {
    setProject(nextProject);
    setDraft(loadSpecDraft(nextProject));
    setNotice("");
  };

  const changeField = (field: keyof SpecDraft, value: string) => {
    setDraft((current) => updateDraftField(project, current, field, value));
  };

  const applyTemplate = () => {
    setDraft(EMPTY_SPEC_DRAFT);
    saveSpecDraft(project, EMPTY_SPEC_DRAFT);
  };

  const saveLocalDraft = () => {
    saveSpecDraft(project, draft);
    setNotice(gt`Draft saved locally`);
  };

  const saveToProject = async () => {
    if (!saveAction.available || project === "") return;
    const result = await saveAction.run({ project, text: formatSpecDraft(draft) });
    setNotice(result.ok ? gt`Spec saved` : gt`Spec could not be saved`);
  };

  const sendToForeman = async () => {
    if (!sendAction.available || project === "") return;
    const result = await sendAction.run({ project, text: message });
    setConfirmOpen(false);
    setNotice(
      result.ok
        ? gt`Sent to Foreman`
        : result.reason === "no-thread"
          ? gt`Pick a Foreman thread for this project first`
          : result.reason === "invalid-text"
            ? gt`The spec is too long to send, or holds a NUL character`
            : gt`Could not send to Foreman`,
    );
  };

  const hasDraft = Object.values(draft).some((value) => value.trim() !== "");

  return (
    <PickGate project={project}>
      {(pick) => (
        <Section id="spec-chat" label={<T>Spec chat</T>}>
          {isNotRead(status) ? (
            <EmptyNote>
              <T>No specs yet. Drafts and sent specs appear here once a project is listed.</T>
            </EmptyNote>
          ) : projects.length === 0 ? (
            <p className="mt-2 text-sm text-arch-forest/75">
              <T>Not collected yet</T>
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-4">
              <div className="grid gap-2">
                <span className="arch-label text-xs text-arch-gold">
                  <T>Project</T>
                </span>
                <Select value={project} onValueChange={(value) => value && selectProject(value)}>
                  <SelectTrigger aria-label={gt`Project`} size="lg">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {projects.map((item) => (
                      <SelectItem key={item.key} value={item.key}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="grid gap-3">
                <Field
                  label={<T>Goal</T>}
                  value={draft.goal}
                  onChange={(value) => changeField("goal", value)}
                />
                <Field
                  label={<T>Who it's for</T>}
                  value={draft.audience}
                  onChange={(value) => changeField("audience", value)}
                />
                <Field
                  label={<T>In scope</T>}
                  value={draft.inScope}
                  onChange={(value) => changeField("inScope", value)}
                />
                <Field
                  label={<T>Out of scope</T>}
                  value={draft.outOfScope}
                  onChange={(value) => changeField("outOfScope", value)}
                />
                <Field
                  label={<T>Acceptance checks</T>}
                  value={draft.acceptance}
                  onChange={(value) => changeField("acceptance", value)}
                />
                <Field
                  label={<T>Risks</T>}
                  value={draft.risks}
                  onChange={(value) => changeField("risks", value)}
                />
              </div>

              <div className="flex flex-wrap gap-2 border-t border-arch-gold/40 pt-3">
                <Button size="lg" variant="outline" onClick={applyTemplate}>
                  <T>Use template</T>
                </Button>
                <Button size="lg" variant="outline" onClick={saveLocalDraft}>
                  <T>Save draft locally</T>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="lg"
                  variant="secondary"
                  disabled={
                    !saveAction.available || saveAction.pending || !hasDraft || project === ""
                  }
                  onClick={saveToProject}
                >
                  <T>Save spec</T>
                </Button>
                <Button
                  size="lg"
                  variant="default"
                  disabled={
                    !sendAction.available || sendAction.pending || !hasDraft || project === ""
                  }
                  onClick={() => setConfirmOpen(true)}
                >
                  <T>Send to Foreman</T>
                </Button>
                {!saveAction.available ? (
                  <span className="text-xs text-arch-forest/75">
                    <T>Project saving unavailable</T>
                  </span>
                ) : null}
              </div>

              {notice !== "" ? (
                <p role="status" className="text-sm text-arch-forest/75">
                  {notice}
                </p>
              ) : null}

              <div className="border-t border-arch-gold/40 pt-3">
                <h3 className="arch-label text-xs font-medium text-arch-gold">
                  <T>Chat history</T>
                </h3>
                <p className="mt-2 text-sm text-arch-forest/75">
                  <T>Not collected yet</T>
                </p>
              </div>
            </div>
          )}

          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>
                  <T>Send this spec to Foreman?</T>
                </DialogTitle>
                <DialogDescription>
                  <T>The first line is fixed. Nothing is sent until you confirm.</T>
                </DialogDescription>
                <p className="mt-2 text-sm" translate="no">
                  {pick.kind === "ready" || pick.kind === "archived"
                    ? `${pick.row.title} · ${pick.row.environmentLabel}`
                    : ""}
                </p>
                {pick.kind !== "ready" ? (
                  <p role="status" className="mt-1 text-sm text-arch-gold">
                    <T>
                      This project has no live Foreman thread. Pick one in the Foreman panel first.
                    </T>
                  </p>
                ) : null}
                {!messageFits ? (
                  <p role="status" className="mt-1 text-sm text-arch-gold">
                    <T>
                      This spec is longer than 4000 characters or holds a NUL character, so it
                      cannot be sent.
                    </T>
                  </p>
                ) : null}
              </DialogHeader>
              <pre className="mx-6 mb-4 max-h-64 overflow-auto whitespace-pre-wrap border-y border-arch-gold/40 py-3 text-sm">
                {message}
              </pre>
              <DialogFooter>
                <DialogAction variant="outline" onClick={() => setConfirmOpen(false)}>
                  <T>Cancel</T>
                </DialogAction>
                <DialogAction
                  variant="default"
                  disabled={
                    !sendAction.available ||
                    sendAction.pending ||
                    pick.kind !== "ready" ||
                    !messageFits
                  }
                  onClick={sendToForeman}
                >
                  <T>Confirm send</T>
                </DialogAction>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        </Section>
      )}
    </PickGate>
  );
}

function Field({
  label,
  value,
  onChange,
}: {
  readonly label: React.ReactNode;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="arch-label text-xs font-medium text-arch-gold">{label}</span>
      <Textarea
        size="sm"
        rows={3}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}
