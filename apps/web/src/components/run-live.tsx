"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@sightform/ui";
import { formatDuration, formatUsd, formatWhen, sumStepCosts } from "@/domain/cost";
import { isTerminal } from "@/domain/types";
import { outputOverflows, outputPreview } from "@/components/output-fold";
import { draftApprovalPreview } from "@/gmail/preview";
import { decideApprovalAction, resolveUnknownAction } from "@/server/actions";
import type { RunView } from "@/server/view";

export function RunLive({ initial, embedded = false, canDecide = true }: { initial: RunView; embedded?: boolean; canDecide?: boolean }) {
  const [data, setData] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const status = data.run.status;
  const selected = data.steps.find((step) => step.id === selectedId) ?? null;
  const cost = sumStepCosts(data.steps);

  useEffect(() => {
    if (isTerminal(status)) return;
    const timer = setInterval(async () => {
      const response = await fetch(`/api/runs/${data.run.id}`, { cache: "no-store" });
      if (!response.ok) return;
      setData((await response.json()) as RunView);
    }, 700);
    return () => clearInterval(timer);
  }, [data.run.id, status]);

  return (
    <div>
      {embedded ? null : (
        <p className="lg-subtitle">
          <Link href="/runs" className="underline-offset-2 hover:underline">
            Runs
          </Link>
          <span aria-hidden="true"> / </span>
          <Link href={`/agents/${data.run.agentId}`} className="underline-offset-2 hover:underline">
            {data.agentName}
          </Link>
        </p>
      )}
      <div className={embedded ? "flex flex-wrap items-end justify-between gap-3" : "mt-2 flex flex-wrap items-end justify-between gap-3"}>
        {embedded ? <h2 className="text-[16px] text-lg-ink">Draft test</h2> : <h1 className="lg-title">Run</h1>}
        <p className="font-num text-[13px] text-lg-muted">
          {data.run.status.replaceAll("_", " ")}
          {data.run.isTest ? " · Test" : ""} · version {data.run.agentVersion}
          {data.run.tainted ? " · Outside content" : ""}
        </p>
      </div>
      {data.run.tainted ? (
        <p className="mt-3 text-[13px] text-lg-ink">Outside content from: {data.run.taintSources.join(", ") || "outside source"}</p>
      ) : null}

      <div className="sf-plate mt-6 grid gap-4 p-4 sm:grid-cols-4">
        <Stat label="Status" value={data.run.status.replaceAll("_", " ")} />
        <Stat label="Duration" value={formatDuration(data.run.startedAt, data.run.endedAt)} />
        <Stat label="Cost" value={formatUsd(cost)} />
        <Stat label="Tokens" value={`${data.run.tokensIn} in / ${data.run.tokensOut} out`} />
      </div>
      <p className="mt-3 break-all font-num text-[12px] text-lg-muted">Trace id {data.run.traceId || "pending"}</p>
      <p className="mt-1 text-[12px] text-lg-muted">
        {data.run.trigger} · started {formatWhen(data.run.startedAt)}
      </p>

      <h2 className="mt-8 text-[18px] text-lg-ink">Input</h2>
      <p className="sf-plate mt-2 whitespace-pre-wrap p-4 text-[14px] text-lg-body">{data.run.input}</p>

      <h2 className="mt-8 text-[18px] text-lg-ink">Timeline</h2>
      <div className={selected ? "mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]" : "mt-3"}>
      <ol aria-live="polite" className="grid gap-3">
        {data.steps.length === 0 ? (
          <li className="sf-plate p-4 text-[14px] text-lg-muted">Waiting for the first step.</li>
        ) : (
          data.steps.map((step) => (
            <li key={step.id} className="sf-plate p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <button
                  type="button"
                  className="font-num text-left text-[12px] uppercase tracking-wide text-lg-muted"
                  aria-pressed={selectedId === step.id}
                  onClick={() => setSelectedId((current) => (current === step.id ? null : step.id))}
                >
                  {step.idx + 1} {step.kind}
                  {step.model ? ` · ${step.model}` : ""}
                  {step.tool ? ` · ${step.tool}` : ""}
                  {step.toolStatus === "outcome_unknown" ? " · outcome unknown" : ""}
                  {step.toolStatus === "in_progress" ? " · in progress" : ""}
                </button>
                <p className="font-num text-[12px] text-lg-ink">
                  {step.kind === "llm" ? `${step.tokensIn} in / ${step.tokensOut} out · ${formatUsd(step.costUsd ?? 0)} · ` : ""}
                  {step.ms !== undefined ? `${step.ms}ms` : ""}
                </p>
              </div>
              {step.kind === "llm" && step.text ? <FoldedOutput text={step.text} /> : null}
              {step.kind === "error" ? <p className="mt-2 text-[14px] text-lg-body">{step.message}</p> : null}
              {step.kind === "tool" && step.detail ? <FoldedOutput text={step.detail} /> : null}
              {step.kind === "approval" ? <p className="mt-2 text-[14px] text-lg-body">{step.detail ?? "Waiting for approval"}</p> : null}
            </li>
          ))
        )}
      </ol>
      {selected ? <StepInspector step={selected} traceId={data.run.traceId} traceHref={data.run.traceHref} /> : null}
      </div>
      {canDecide && data.pendingApproval ? (
        <form action={decideApprovalAction} className="sf-plate mt-4 grid gap-3 p-4">
          <h2 className="text-[16px] text-lg-ink">Waiting for approval</h2>
          <p className="text-[14px] text-lg-body">
            {data.pendingApproval.tool} · {data.pendingApproval.reason}
          </p>
          <DraftPreview tool={data.pendingApproval.tool} args={data.pendingApproval.args} />
          <p className="whitespace-pre-wrap font-num text-[13px] text-lg-body">{data.pendingApproval.args}</p>
          <input type="hidden" name="runId" value={data.run.id} />
          <input type="hidden" name="approvalId" value={data.pendingApproval.id} />
          {embedded ? <input type="hidden" name="returnTo" value={`/agents/${data.run.agentId}?test=${data.run.id}`} /> : null}
          <div className="flex gap-2">
            <Button type="submit" name="decision" value="approved" variant="black">
              Approve
            </Button>
            <Button type="submit" name="decision" value="rejected" variant="ghost">
              Reject
            </Button>
          </div>
        </form>
      ) : null}
      {data.run.output ? (
        <>
          <h2 className="mt-8 text-[18px] text-lg-ink">Result</h2>
          <div className="sf-plate mt-2 p-4">
            <FoldedOutput text={data.run.output} />
          </div>
        </>
      ) : null}
      {data.run.status === "outcome_unknown" ? (
        <form action={resolveUnknownAction} className="sf-plate mt-4 grid gap-3 p-4">
          <h2 className="text-[16px] text-lg-ink">Outcome unknown</h2>
          <p className="text-[14px] text-lg-body">This write may have reached the other system. The outcome was not stored. Mark it done, or retry the call once.</p>
          <input type="hidden" name="runId" value={data.run.id} />
          <div className="flex gap-2">
            <Button type="submit" name="decision" value="done" variant="black">
              Mark done
            </Button>
            <Button type="submit" name="decision" value="retry" variant="raised">
              Retry once
            </Button>
          </div>
        </form>
      ) : null}
      {data.run.error ? <p className="mt-4 text-[13px] text-lg-ink">{data.run.error}</p> : null}
    </div>
  );
}

function DraftPreview({ tool, args }: { tool: string; args: string }) {
  let parsed: unknown = args;
  try {
    parsed = JSON.parse(args) as unknown;
  } catch {
    parsed = args;
  }
  const preview = draftApprovalPreview(tool, parsed);
  if (!preview) return null;
  return (
    <div className="grid gap-1 text-[14px] text-lg-body">
      <p>To: {preview.to}</p>
      {preview.cc ? <p>Cc: {preview.cc}</p> : null}
      <p>Subject: {preview.subject}</p>
      <p className="whitespace-pre-wrap">Body: {preview.body}</p>
    </div>
  );
}

function StepInspector({ step, traceId, traceHref }: { step: RunView["steps"][number]; traceId: string; traceHref: string | null }) {
  return (
    <aside aria-label="Step inspector" className="sf-plate h-fit p-4">
      <h2 className="text-[16px] text-lg-ink">
        Step {step.idx + 1} {step.kind}
      </h2>
      <dl className="mt-3 grid gap-2 text-[13px]">
        <Field label="Duration" value={step.ms !== undefined ? `${step.ms}ms` : "—"} />
        <Field label="Tokens" value={step.tokensIn !== undefined ? `${step.tokensIn} in / ${step.tokensOut ?? 0} out` : "—"} />
        <Field label="Cost" value={step.costUsd !== undefined ? formatUsd(step.costUsd) : "—"} />
        <Field label="Retries" value={String(step.retries ?? 0)} />
        <Field label="Idempotency key" value={step.idempotencyKey ?? "—"} />
      </dl>
      {traceHref ? (
        <a href={traceHref} className="mt-3 block text-[13px] underline-offset-2 hover:underline">
          Trace
        </a>
      ) : (
        <p className="mt-3 break-all font-num text-[12px] text-lg-muted">Trace id {traceId || "pending"}</p>
      )}
      {step.input ? <Block label="Input" text={step.input} /> : null}
      {step.output ? <Block label="Output" text={step.output} /> : null}
      {step.args ? <Block label="Arguments" text={step.args} /> : null}
      {step.result ? <Block label="Result" text={step.result} /> : null}
      {step.error ? <Block label="Error" text={step.error} /> : null}
    </aside>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-lg-muted">{label}</dt>
      <dd className="break-all font-num text-lg-ink">{value}</dd>
    </div>
  );
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-3">
      <p className="text-[12px] text-lg-muted">{label}</p>
      <FoldedOutput text={text} />
    </div>
  );
}

function FoldedOutput({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!outputOverflows(text)) return <p className="mt-2 whitespace-pre-wrap text-[14px] text-lg-body">{text}</p>;
  return (
    <div className="mt-2">
      {open ? (
        <div className="max-h-80 overflow-y-auto whitespace-pre-wrap text-[14px] text-lg-body">{text}</div>
      ) : (
        <p className="whitespace-pre-wrap text-[14px] text-lg-body">{outputPreview(text)}</p>
      )}
      <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setOpen((value) => !value)}>
        {open ? "Hide full output" : "Show full output"}
      </Button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-lg-muted">{label}</p>
      <p className="mt-1 truncate font-num text-[18px] text-lg-ink">{value}</p>
    </div>
  );
}
