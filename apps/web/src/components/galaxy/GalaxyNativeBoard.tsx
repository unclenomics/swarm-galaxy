import { useAtomValue } from "@effect/atom-react";
import { withDeviceHubQuery } from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GalaxyControlRoom,
  GalaxyOps,
  GalaxyTicket,
  GalaxyTickets,
} from "@t3tools/contracts/galaxy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ClapperboardIcon,
  ClipboardListIcon,
  Gamepad2Icon,
  LaptopIcon,
  MonitorIcon,
  OrbitIcon,
  RadioIcon,
  RouteIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { galaxyAtoms, useGalaxyReviewAccess } from "../../state/galaxy";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { GalaxyNewTicket, GalaxyReviewActions, GalaxyTicketActions } from "./GalaxyTicketActions";

const panels = [
  ["control", OrbitIcon],
  ["tickets", ClipboardListIcon],
  ["review", ClapperboardIcon],
  ["routing", RouteIcon],
  ["health", ActivityIcon],
] as const;
type Panel = (typeof panels)[number][0];
type ControlRoom = typeof GalaxyControlRoom.Type;
type TicketList = typeof GalaxyTickets.Type;
type Operations = typeof GalaxyOps.Type;
type Machine = ControlRoom["machines"][number];
type Target = { readonly environmentId: EnvironmentId; readonly input: Record<string, never> };

const surface = "min-w-0 rounded-xl border border-border bg-card text-card-foreground";
const muted = "text-sm text-muted-foreground";

function Result<A, E>({
  result,
  children,
}: {
  readonly result: AsyncResult.AsyncResult<A, E>;
  readonly children: (value: A) => ReactNode;
}) {
  const gt = useGT();
  if (AsyncResult.isFailure(result)) {
    return (
      <p role="alert" className="rounded-xl border border-destructive/40 p-4 text-sm">
        {gt`Could not load this board view. Check the linked environment and reload the board.`}
      </p>
    );
  }
  if (AsyncResult.isSuccess(result)) return children(result.value);
  return <Spinner aria-label={gt`Loading board`} className="m-4" />;
}

function useMachineNames() {
  const gt = useGT();
  return {
    desktop: gt`PC 1 · Desktop`,
    laptop: gt`PC 2 · Laptop`,
    deck: gt`PC 3 · Steam Deck`,
  };
}

function MachineCard({ machine }: { readonly machine: Machine }) {
  const gt = useGT();
  const names = useMachineNames();
  const Icon = { desktop: MonitorIcon, laptop: LaptopIcon, deck: Gamepad2Icon }[machine.id];
  const workers = new Map(machine.node?.workers.map((worker) => [worker.threadId, worker]));
  const modes = { unity: "Unity", headless: gt`Headless`, both: gt`Both`, off: gt`Off` };
  return (
    <section className={surface}>
      <header className="flex flex-wrap items-center gap-2 border-b p-4">
        <Icon aria-hidden="true" className="size-4 text-primary" />
        <h2 className="flex-1 font-semibold">{names[machine.id]}</h2>
        <span className={cn("text-xs", machine.online ? "text-primary" : "text-muted-foreground")}>
          {machine.online ? gt`Online` : gt`Offline`}
        </span>
      </header>
      <ul className="grid grid-cols-2 gap-2 p-3">
        {machine.slots.map((slot) => (
          <li
            key={slot.id}
            className="min-w-0 rounded-lg border border-border bg-background/50 p-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span className="font-mono text-xs font-semibold">{slot.id}</span>
              <span className="text-xs text-muted-foreground">{modes[slot.mode]}</span>
            </div>
            {slot.leases.length ? (
              <ul className="mt-2 space-y-2">
                {slot.leases.map((lease) => {
                  const worker = workers.get(lease.thread_id);
                  return (
                    <li key={lease.thread_id} className="break-words text-xs">
                      <div className="font-medium">{lease.task_id || lease.owner}</div>
                      <div className="text-muted-foreground">
                        {worker
                          ? [worker.model, worker.status].filter(Boolean).join(" · ")
                          : lease.owner}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                {slot.mode === "off" ? gt`Disabled` : machine.online ? gt`Free` : gt`Unavailable`}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ControlPanel({ room }: { readonly room: ControlRoom }) {
  const gt = useGT();
  const alien = room.machines.flatMap((machine) =>
    (machine.node?.workers ?? [])
      .filter((worker) => worker.source !== "t3")
      .map((worker) => ({ machine: machine.id, worker })),
  );
  const names = useMachineNames();
  return (
    <>
      <header className="relative isolate overflow-hidden rounded-xl border border-primary/30 bg-card p-6 text-card-foreground">
        <div
          aria-hidden="true"
          className="absolute -right-10 -top-32 -z-10 size-96 rounded-full border border-primary/20"
        >
          <div className="absolute inset-[13%] rounded-full border border-primary/25" />
          <div className="absolute inset-[27%] rounded-full border border-primary/30" />
          <div className="absolute inset-[41%] rounded-full bg-primary/20 blur-md" />
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-primary">
          <RadioIcon aria-hidden="true" className="size-4" />
          {gt`Live telemetry`}
        </div>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">{gt`Galaxy Well`}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {gt`${{ online: room.machines.filter((machine) => machine.online).length }} of ${{ total: room.machines.length }} machines online`}
        </p>
      </header>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
        {room.machines.map((machine) => (
          <MachineCard key={machine.id} machine={machine} />
        ))}
      </div>
      <section className={cn(surface, "p-4")}>
        <h2 className="mb-2 font-semibold">{gt`Alien workers`}</h2>
        {alien.length ? (
          <ul className="divide-y divide-border">
            {alien.map(({ machine, worker }) => (
              <li
                key={JSON.stringify([machine, worker.threadId])}
                className="flex flex-wrap gap-x-3 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 break-words">
                  {worker.title || worker.threadId}
                </span>
                <span className="text-muted-foreground">
                  {names[machine]} · {worker.model} · {worker.status}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={muted}>{gt`No external workers reporting`}</p>
        )}
      </section>
    </>
  );
}

function TicketDetail({
  environmentId,
  id,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
}) {
  const gt = useGT();
  const result = useAtomValue(galaxyAtoms.get({ environmentId, input: { id } }));
  return (
    <section
      aria-label={gt`Ticket details`}
      className={cn(surface, "order-first self-start p-4 xl:order-none")}
    >
      <Result result={result}>
        {(value) =>
          value.kind === "ticket" ? (
            <>
              <p className="font-mono text-xs text-muted-foreground">{id}</p>
              <h2 className="mt-1 text-lg font-semibold">{value.ticket.title}</h2>
              {value.ticket.question && (
                <p className="mt-3 rounded-md border p-3 text-sm">{value.ticket.question}</p>
              )}
              <p className="mt-3 whitespace-pre-wrap break-words text-sm">{value.ticket.body}</p>
              {value.ticket.done_when && (
                <>
                  <h3 className="mt-4 text-sm font-semibold">{gt`Done when`}</h3>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm">
                    {value.ticket.done_when}
                  </p>
                </>
              )}
              {value.ticket.blockers.length > 0 && (
                <p className="mt-3 text-sm">{gt`Blocked by ${{ tickets: value.ticket.blockers.join(", ") }}`}</p>
              )}
              <GalaxyTicketActions environmentId={environmentId} ticket={value.ticket} />
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold">{value.group.name}</h2>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm">{value.group.body}</p>
            </>
          )
        }
      </Result>
    </section>
  );
}

function TicketRow({
  ticket,
  selected,
  onSelect,
}: {
  readonly ticket: GalaxyTicket;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="grid w-full grid-cols-[5.5rem_1fr] gap-2 px-3 py-2.5 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent"
      >
        <span className="break-words font-mono text-xs text-muted-foreground">{ticket.id}</span>
        <span className="min-w-0 break-words">
          <span className="block">{ticket.title}</span>
          <span className="text-xs text-muted-foreground">
            {[
              ticket.game.toUpperCase(),
              ticket.state,
              ticket.priority ? gt`P${{ priority: ticket.priority }}` : "",
              ticket.owner,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </button>
    </li>
  );
}

function TicketsPanel({
  tickets,
  environmentId,
}: {
  readonly tickets: TicketList;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [sprintId, setSprintId] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const sprint = tickets.sprints.find((item) => item.id === sprintId);
  const activeOrder = (
    sprint ? [sprint] : tickets.sprints.filter((item) => item.state === "active")
  ).flatMap((item) => item.items);
  const ranks = new Map(activeOrder.map((id, index) => [id, index]));
  const rankOf = (ticket: GalaxyTicket) =>
    ranks.get(ticket.id) ?? ranks.get(ticket.grp) ?? activeOrder.length;
  const search = query.trim().toLowerCase();
  const found = tickets.tickets
    .filter((ticket) => {
      if (sprint && rankOf(ticket) >= activeOrder.length) return false;
      if (!sprint && !search && (ticket.state === "done" || ticket.state === "dropped"))
        return false;
      return (
        !search ||
        [ticket.id, ticket.title, ticket.game].some((text) => text.toLowerCase().includes(search))
      );
    })
    .sort(
      (left, right) =>
        rankOf(left) - rankOf(right) ||
        left.priority - right.priority ||
        left.id.localeCompare(right.id, undefined, { numeric: true }),
    );
  const [shown, setShown] = useState(100);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={sprint ? "outline" : "secondary"}
          aria-pressed={!sprint}
          onClick={() => setSprintId(null)}
        >{gt`Backlog`}</Button>
        {tickets.sprints.map((item) => (
          <Button
            key={item.id}
            variant={item.id === sprint?.id ? "secondary" : "outline"}
            aria-pressed={item.id === sprint?.id}
            onClick={() => setSprintId(item.id)}
          >
            {item.name} · {item.state}
          </Button>
        ))}
      </div>
      <GalaxyNewTicket environmentId={environmentId} onCreated={setSelected} />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className={surface}>
          <div className="border-b p-3">
            <Input
              type="search"
              aria-label={gt`Find a ticket`}
              placeholder={gt`Search by ID, title or project`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {found.length ? (
            <ul className="divide-y divide-border">
              {found.slice(0, shown).map((ticket) => (
                <TicketRow
                  key={ticket.id}
                  ticket={ticket}
                  selected={ticket.id === selected}
                  onSelect={() => setSelected(ticket.id)}
                />
              ))}
            </ul>
          ) : (
            <p className={cn(muted, "p-4")}>{gt`No matching tickets`}</p>
          )}
          {found.length > shown && (
            <Button
              variant="ghost"
              className="m-2"
              onClick={() => setShown((value) => value + 100)}
            >{gt`Show more tickets`}</Button>
          )}
        </section>
        {selected && <TicketDetail key={selected} id={selected} environmentId={environmentId} />}
      </div>
    </>
  );
}

function ReviewVideo({
  environmentId,
  task,
  index,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: string;
  readonly index: number;
}) {
  const access = useGalaxyReviewAccess(environmentId);
  const gt = useGT();
  return (
    <Result result={access}>
      {(value) => {
        const url = new URL(value.httpBase);
        url.searchParams.set("task", task);
        url.searchParams.set("i", String(index));
        return (
          <video
            aria-label={gt`Review clip for ${{ task }}`}
            className="mt-3 max-h-[60vh] w-full rounded-md bg-black"
            controls
            preload="metadata"
            src={withDeviceHubQuery(url.href, value)}
          />
        );
      }}
    </Result>
  );
}

function ReviewPanel({
  ops,
  environmentId,
}: {
  readonly ops: Operations;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const [playing, setPlaying] = useState<{ task: string; index: number } | null>(null);
  return (
    <>
      <div className="grid gap-3">
        {ops.pending.length ? (
          ops.pending.map((review) => (
            <article className={cn(surface, "p-4")} key={review.task}>
              <p className="font-mono text-xs text-primary">{review.task}</p>
              <h2 className="mt-1 font-semibold">{review.summary || review.task}</h2>
              {review.change && <p className={cn(muted, "mt-1")}>{review.change}</p>}
              {review.look?.length ? (
                <ul className="mt-2 list-inside list-disc text-sm">
                  {[...new Set(review.look)].map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {review.clips.map((clip, index) => (
                  <Button
                    key={JSON.stringify([clip, index])}
                    variant="outline"
                    aria-pressed={playing?.task === review.task && playing.index === index}
                    onClick={() => setPlaying({ task: review.task, index })}
                  >
                    {gt`Watch clip ${{ number: index + 1 }}`}
                  </Button>
                ))}
              </div>
              <GalaxyReviewActions environmentId={environmentId} id={review.task} />
              {playing?.task === review.task && (
                <ReviewVideo
                  key={playing.index}
                  environmentId={environmentId}
                  task={review.task}
                  index={playing.index}
                />
              )}
            </article>
          ))
        ) : (
          <p className={cn(surface, muted, "p-4")}>{gt`Nothing waiting for review`}</p>
        )}
      </div>
      <section className={cn(surface, "p-4")}>
        <h2 className="mb-2 font-semibold">{gt`Film and build queue`}</h2>
        {ops.jobs.length ? (
          <ul className="divide-y divide-border">
            {ops.jobs.map((job) => (
              <li key={job.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>
                  {job.kind} · {job.scenario || job.target || job.label || job.id}
                </span>
                <span className="text-muted-foreground">{job.state}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={muted}>{gt`The queue is empty`}</p>
        )}
      </section>
      {ops.blocks.length > 0 && (
        <section className={cn(surface, "p-4")}>
          <h2 className="mb-2 font-semibold">{gt`Blockers`}</h2>
          <ul className="divide-y divide-border">
            {ops.blocks.map((block) => (
              <li key={block.id} className="py-2 text-sm">
                <strong>{block.task}</strong> · {block.ask}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function RoutingPanel({ room }: { readonly room: ControlRoom }) {
  const gt = useGT();
  const names = useMachineNames();
  return (
    <>
      <section className={cn(surface, "p-4")}>
        <h2 className="mb-3 font-semibold">{gt`Model buckets`}</h2>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 text-sm">
          {Object.entries(room.modelTiers.tiers).map(([tier, models]) => (
            <div key={tier} className="min-w-0 rounded-md border p-3">
              <dt className="font-semibold">{tier}</dt>
              <dd className="mt-1 break-words text-muted-foreground">
                {models
                  .map((model) =>
                    [model.provider, model.model, model.effort].filter(Boolean).join(" · "),
                  )
                  .join(", ") || gt`No models`}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className={cn(surface, "p-4")}>
        <h2 className="mb-2 font-semibold">{gt`Project workers`}</h2>
        <ul className="divide-y divide-border text-sm">
          {Object.entries(room.routing.projectWorkers ?? {}).map(([project, machines]) => (
            <li key={project} className="flex flex-wrap gap-x-4 gap-y-1 py-2">
              <strong className="min-w-20">{project}</strong>
              {Object.entries(machines).map(([machine, setting]) => (
                <span key={machine} className="text-muted-foreground">
                  {machine} · {typeof setting === "string" ? setting : setting ? gt`On` : gt`Off`}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </section>
      {room.machines.map((machine) => (
        <section key={machine.id} className={cn(surface, "p-4")}>
          <h2 className="mb-3 font-semibold">{names[machine.id]}</h2>
          {machine.node?.providers.length ? (
            <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
              {machine.node.providers.map((provider) => (
                <li key={provider.instanceId} className="min-w-0 rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="break-words font-medium">{provider.instanceId}</span>
                    <span className="text-muted-foreground">
                      {provider.enabled ? provider.status : gt`Disabled`}
                    </span>
                  </div>
                  {provider.windows.map((window) => (
                    <label key={window.id} className="mt-2 block text-xs">
                      <span className="flex justify-between gap-2">
                        <span>{window.label}</span>
                        <span>{gt`${{ percent: Math.round(window.usedPercent) }}% used`}</span>
                      </span>
                      <meter
                        min={0}
                        max={100}
                        value={window.usedPercent}
                        className="mt-1 block h-2 w-full"
                      />
                    </label>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className={muted}>{gt`No provider data`}</p>
          )}
        </section>
      ))}
    </>
  );
}

function HealthPanel({ room }: { readonly room: ControlRoom }) {
  const gt = useGT();
  const names = useMachineNames();
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
      {room.machines.map((machine) => {
        const resources = machine.node?.resources;
        return (
          <section className={cn(surface, "p-4")} key={machine.id}>
            <h2 className="font-semibold">{names[machine.id]}</h2>
            {resources ? (
              <dl className="mt-3 grid grid-cols-[1fr_auto] gap-2 text-sm">
                <dt>{gt`CPU load`}</dt>
                <dd>
                  {resources.cpuUtilization === null
                    ? gt`Unavailable`
                    : gt`${{ percent: Math.round(resources.cpuUtilization * 100) }}%`}
                </dd>
                <dt>{gt`Memory available`}</dt>
                <dd>{formatBytes(resources.availableMemoryBytes)}</dd>
                <dt>{gt`Disk available`}</dt>
                <dd>
                  {resources.diskFreeBytes == null
                    ? gt`Unavailable`
                    : formatBytes(resources.diskFreeBytes)}
                </dd>
              </dl>
            ) : (
              <p className={cn(muted, "mt-3")}>{gt`Machine offline`}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function NativePanel({ panel, target }: { readonly panel: Panel; readonly target: Target }) {
  if (panel === "tickets") return <TicketsView target={target} />;
  if (panel === "review") return <ReviewView target={target} />;
  return <MachineView target={target} panel={panel} />;
}

function TicketsView({ target }: { readonly target: Target }) {
  const result = useAtomValue(galaxyAtoms.tickets(target));
  return (
    <Result result={result}>
      {(tickets) => <TicketsPanel tickets={tickets} environmentId={target.environmentId} />}
    </Result>
  );
}

function ReviewView({ target }: { readonly target: Target }) {
  const result = useAtomValue(galaxyAtoms.ops(target));
  return (
    <Result result={result}>
      {(ops) => <ReviewPanel ops={ops} environmentId={target.environmentId} />}
    </Result>
  );
}

function MachineView({
  target,
  panel,
}: {
  readonly target: Target;
  readonly panel: "control" | "routing" | "health";
}) {
  const result = useAtomValue(galaxyAtoms.controlRoom(target));
  return (
    <Result result={result}>
      {(room) => {
        if (panel === "routing") return <RoutingPanel room={room} />;
        if (panel === "health") return <HealthPanel room={room} />;
        return <ControlPanel room={room} />;
      }}
    </Result>
  );
}

export function GalaxyNativeBoard({
  environmentId,
  reloads,
}: {
  readonly environmentId: EnvironmentId;
  readonly reloads: number;
}) {
  const gt = useGT();
  const [panel, setPanel] = useState<Panel>("control");
  const labels = {
    control: gt`Control Room`,
    tickets: gt`To-Do`,
    review: gt`Review`,
    routing: gt`Models & Routing`,
    health: gt`Server Dash`,
  };
  return (
    <div className="flex size-full min-w-0 flex-col" data-galaxy-native-board="">
      <nav
        aria-label={gt`Galaxy board views`}
        className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2"
      >
        {panels.map(([id, Icon]) => (
          <Button
            key={id}
            variant={panel === id ? "secondary" : "ghost"}
            aria-pressed={panel === id}
            onClick={() => setPanel(id)}
          >
            <Icon aria-hidden="true" /> {labels[id]}
          </Button>
        ))}
      </nav>
      <div
        aria-label={labels[panel]}
        role="region"
        className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto grid max-w-[95rem] gap-3 p-3 sm:p-4">
          <NativePanel key={reloads} target={{ environmentId, input: {} }} panel={panel} />
        </div>
      </div>
    </div>
  );
}
