import {
  atomCommandFailureMessage,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { GalaxyGameKey, type GalaxyTicket } from "@t3tools/contracts/galaxy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState, type FormEvent } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { galaxyAtoms } from "../../state/galaxy";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const isGalaxyGame = Schema.is(GalaxyGameKey);

function useSubmission() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (
    command: () => Promise<AtomCommandResult<unknown, unknown>>,
    onSuccess?: () => void,
  ) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await command();
      if (AsyncResult.isFailure(result)) setError(atomCommandFailureMessage(result));
      else onSuccess?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    setBusy(false);
  };
  return { busy, error, submit };
}

export function GalaxyNewTicket({
  environmentId,
  onCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly onCreated: (id: string) => void;
}) {
  const gt = useGT();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const create = useAtomCommand(galaxyAtoms.create);
  const { busy, error, submit } = useSubmission();
  if (!allowed) return null;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const id = String(form.get("id")).trim();
    const game = form.get("game");
    const title = String(form.get("title")).trim();
    if (!id || !title || !isGalaxyGame(game)) return;
    void submit(
      () =>
        create({
          environmentId,
          input: {
            id,
            title,
            game,
            body: String(form.get("body")),
            done_when: String(form.get("done")),
          },
        }),
      () => {
        element.reset();
        onCreated(id.toUpperCase());
      },
    );
  }

  return (
    <details className="rounded-xl border bg-card p-3 text-sm">
      <summary className="cursor-pointer font-medium">{gt`Create ticket`}</summary>
      <form className="mt-3 grid gap-3" onSubmit={save}>
        <fieldset disabled={busy} className="grid gap-2">
          <label className="grid gap-1">
            {gt`Ticket ID`}
            <Input name="id" required maxLength={128} />
          </label>
          <label className="grid gap-1">
            {gt`Project`}
            <select name="game" className="h-9 rounded-md border bg-background px-2">
              {GalaxyGameKey.literals.map((game) => (
                <option key={game} value={game}>
                  {game.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            {gt`Title`}
            <Input name="title" required maxLength={512} />
          </label>
          <label className="grid gap-1">
            {gt`Description`}
            <Textarea name="body" maxLength={131072} />
          </label>
          <label className="grid gap-1">
            {gt`Done when`}
            <Textarea name="done" maxLength={8192} />
          </label>
          <Button type="submit" className="justify-self-start">{gt`Save ticket`}</Button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}

export function GalaxyTicketActions({
  environmentId,
  ticket,
}: {
  readonly environmentId: EnvironmentId;
  readonly ticket: GalaxyTicket;
}) {
  const gt = useGT();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const transition = useAtomCommand(galaxyAtoms.transition);
  const priority = useAtomCommand(galaxyAtoms.priority);
  const { busy, error, submit } = useSubmission();
  const [action, setAction] = useState("");
  const refresh = () =>
    appAtomRegistry.refresh(galaxyAtoms.get({ environmentId, input: { id: ticket.id } }));
  if (!allowed) return null;
  const actions = [
    ...(ticket.state === "open" && !ticket.blockers.length
      ? [{ value: "claim" as const, label: gt`Claim`, field: gt`Claimed by` }]
      : []),
    ...(ticket.state === "claimed"
      ? [{ value: "done" as const, label: gt`Complete`, field: gt`Delivered revision` }]
      : []),
    ...(ticket.state === "open" || ticket.state === "claimed"
      ? [{ value: "block" as const, label: gt`Block`, field: gt`Question or blocker` }]
      : []),
    ...(ticket.state === "waiting"
      ? [{ value: "answer" as const, label: gt`Answer`, field: gt`Answer` }]
      : []),
  ];
  const selected = actions.find((item) => item.value === action);
  return (
    <div className="mt-4 grid gap-3 border-t pt-3 text-sm">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = Number(new FormData(event.currentTarget).get("priority"));
          void submit(
            () => priority({ environmentId, input: { id: ticket.id, priority: value } }),
            refresh,
          );
        }}
      >
        <label className="grid gap-1">
          {gt`Priority`}
          <select
            key={ticket.priority}
            name="priority"
            defaultValue={ticket.priority}
            disabled={busy}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value={0}>{gt`Default`}</option>
            <option value={1}>{gt`1 · First`}</option>
            <option value={2}>{gt`2 · Soon`}</option>
            <option value={3}>{gt`3 · Normal`}</option>
            <option value={4}>{gt`4 · Later`}</option>
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={busy}>{gt`Save priority`}</Button>
      </form>
      {actions.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected) return;
            const text = String(new FormData(event.currentTarget).get("text")).trim();
            if (!text) return;
            void submit(
              () =>
                transition({
                  environmentId,
                  input: { id: ticket.id, action: selected.value, text },
                }),
              () => {
                setAction("");
                refresh();
              },
            );
          }}
        >
          <label className="grid gap-1">
            {gt`Ticket action`}
            <select
              value={selected?.value ?? ""}
              onChange={(event) => setAction(event.target.value)}
              disabled={busy}
              className="h-9 rounded-md border bg-background px-2"
            >
              <option value="">{gt`Choose an action`}</option>
              {actions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <>
              <label className="grid min-w-32 flex-1 gap-1">
                {selected.field}
                <Input key={selected.value} name="text" maxLength={8192} required disabled={busy} />
              </label>
              <Button type="submit" variant="outline" disabled={busy}>
                {selected.label}
              </Button>
            </>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function GalaxyReviewActions({
  environmentId,
  id,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
}) {
  const gt = useGT();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const transition = useAtomCommand(galaxyAtoms.transition);
  const { busy, error, submit } = useSubmission();
  const [decision, setDecision] = useState<"approve" | "return" | null>(null);
  const [submitted, setSubmitted] = useState(false);
  if (!allowed) return null;
  if (submitted) return <p role="status" className="mt-2 text-sm">{gt`Review decision saved`}</p>;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {decision === null ? (
        <>
          <Button variant="outline" onClick={() => setDecision("approve")}>{gt`Approve`}</Button>
          <Button variant="outline" onClick={() => setDecision("return")}>{gt`Send back`}</Button>
        </>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const note = String(new FormData(event.currentTarget).get("note")).trim();
            if (decision === "return" && !note) return;
            void submit(
              () => transition({ environmentId, input: { id, action: decision, note } }),
              () => setSubmitted(true),
            );
          }}
        >
          <label className="grid gap-1 text-sm">
            {gt`Review note`}
            <Input name="note" required={decision === "return"} maxLength={8192} disabled={busy} />
          </label>
          <Button type="submit" disabled={busy}>
            {decision === "approve" ? gt`Confirm approval` : gt`Confirm send back`}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => setDecision(null)}
          >{gt`Cancel`}</Button>
        </form>
      )}
      {error && (
        <p role="alert" className="w-full text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
