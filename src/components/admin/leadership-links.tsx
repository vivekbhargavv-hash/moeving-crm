"use client";

import { Check, Copy, ExternalLink, Link2, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Badge, Button, Card, CardHeader, Field, Input, Sheet } from "@/components/ui";
import { showToast } from "@/lib/toast";
import { formatDate, formatDateTimeInIndia, num } from "@/lib/utils";
import { createLeadershipLink, revokeLeadershipLink } from "@/server/leadership-actions";

type Link = {
  id: string;
  label: string;
  token: string;
  createdAt: Date;
  lastViewedAt: Date | null;
  viewCount: number;
  revoked: boolean;
};

export function LeadershipLinks({ base, links }: { base: string; links: Link[] }) {
  const router = useRouter();
  const [making, setMaking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const active = links.filter((l) => !l.revoked);
  const revoked = links.filter((l) => l.revoked);

  function create(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await createLeadershipLink(String(formData.get("label") ?? ""));
      if (!result.ok) return setError(result.error);
      setMaking(false);
      showToast("Link made — copy it below");
      router.refresh();
    });
  }

  function revoke(l: Link) {
    if (!window.confirm(`Switch off the link for "${l.label}"? It stops opening at once.`)) return;
    startTransition(async () => {
      const result = await revokeLeadershipLink(l.id);
      showToast(result.ok ? "Link switched off" : result.error);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4 pb-8">
      <Card>
        <CardHeader
          title="Links"
          action={
            <Button size="sm" variant="secondary" onClick={() => setMaking(true)}>
              <Plus size={15} /> New link
            </Button>
          }
        />
        <div className="divide-y divide-line border-t border-line">
          {active.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-muted">
              No link yet. Make one for each person who should see the page.
            </p>
          ) : (
            active.map((l) => (
              <LinkRow key={l.id} l={l} url={base + l.token} onRevoke={() => revoke(l)} pending={pending} />
            ))
          )}
          {revoked.map((l) => (
            <LinkRow key={l.id} l={l} url={base + l.token} />
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="What the page shows" />
        <ul className="list-disc space-y-1.5 pb-4 pl-8 pr-4 text-[13px] text-muted">
          <li>
            <b className="text-ink">Deployment</b> — won deals: sold, deployed, still
            to deploy and dropped, and what is still to deploy by month.
          </li>
          <li>
            <b className="text-ink">Forecast</b> — open deals by the month they are
            expected to close, counting each deal&apos;s full fleet.
          </li>
          <li>
            Grouped by city, vehicle category (1T, 1.7T, HCV) or client, in vehicles
            or rupees a month. Always live.
          </li>
          <li>
            It never shows deal owners, costs, margins or notes, and it cannot change
            anything.
          </li>
        </ul>
      </Card>

      <Sheet
        open={making}
        onClose={() => setMaking(false)}
        title="New leadership link"
        action={create}
        footer={
          <Button type="submit" variant="brand" className="w-full" disabled={pending}>
            {pending ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}
            Make link
          </Button>
        }
      >
        <Field label="Who is it for?" hint="Their name or role — only you see this.">
          <Input name="label" required autoFocus placeholder="e.g. CEO" maxLength={80} />
        </Field>
        {error ? (
          <p role="alert" className="mt-2 text-[13px] font-medium text-rose-700">
            {error}
          </p>
        ) : null}
      </Sheet>
    </div>
  );
}

function LinkRow({
  l,
  url,
  onRevoke,
  pending,
}: {
  l: Link;
  url: string;
  onRevoke?: () => void;
  pending?: boolean;
}) {
  const [copied, setCopied] = React.useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Link", url);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-2">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm font-medium">
          <span className="truncate">{l.label}</span>
          {l.revoked ? <Badge className="bg-slate-100 text-slate-600">Switched off</Badge> : null}
        </p>
        {onRevoke ? (
          <Button size="sm" variant="ghost" onClick={onRevoke} disabled={pending}>
            Switch off
          </Button>
        ) : null}
      </div>
      <p className="mt-0.5 text-[12.5px] text-muted">
        Made {formatDate(l.createdAt)} ·{" "}
        {l.viewCount
          ? `opened ${num(l.viewCount)} ${l.viewCount === 1 ? "time" : "times"}, last ${formatDateTimeInIndia(l.lastViewedAt!)}`
          : "not opened yet"}
      </p>
      {!l.revoked ? (
        <div className="mt-2 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-xl border border-line bg-canvas px-3 py-2.5 text-[12.5px]">
            {url}
          </code>
          <Button type="button" size="icon" variant="secondary" onClick={copy} aria-label="Copy link">
            {copied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
          </Button>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            aria-label="Open the page"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink hover:bg-canvas"
          >
            <ExternalLink size={16} />
          </a>
        </div>
      ) : null}
    </div>
  );
}
