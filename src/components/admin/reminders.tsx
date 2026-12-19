"use client";

import { BellRing, CheckCircle2, CircleAlert, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { STALE_DAYS_MAX, STALE_DAYS_MIN } from "@/lib/stale-deals";
import { showToast } from "@/lib/toast";
import { sendTestReminder, updateStaleDays } from "@/server/settings-actions";

type Owner = { id: string; name: string; count: number; oldest: number };

export function ReminderSettings({
  staleAfterDays,
  pushReady,
  emailReady,
  owners,
}: {
  staleAfterDays: number;
  pushReady: boolean;
  emailReady: boolean;
  owners: Owner[];
}) {
  const router = useRouter();
  const [value, setValue] = React.useState(String(staleAfterDays));
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();
  const [testing, startTesting] = React.useTransition();
  const total = owners.reduce((s, o) => s + o.count, 0);

  React.useEffect(() => setValue(String(staleAfterDays)), [staleAfterDays]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startSaving(async () => {
      const result = await updateStaleDays(value);
      if (!result.ok) return setError(result.error);
      showToast("Saved");
      router.refresh();
    });
  }

  function test() {
    startTesting(async () => {
      const result = await sendTestReminder();
      showToast(result.ok ? (result.message ?? "Sent") : result.error);
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="When a deal needs an update" />
        <form onSubmit={save} className="flex items-end gap-2 px-4 pb-4">
          <Field
            label="Days with no note or stage change"
            hint={`Applies to every open stage, First Contact to Contracting. ${STALE_DAYS_MIN}–${STALE_DAYS_MAX} days.`}
            className="flex-1"
          >
            <Input
              type="number"
              inputMode="numeric"
              min={STALE_DAYS_MIN}
              max={STALE_DAYS_MAX}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
            />
          </Field>
          <Button
            variant="brand"
            className="mb-[22px] h-12"
            disabled={saving || value === String(staleAfterDays)}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </form>
        {error ? (
          <p role="alert" className="-mt-2 px-4 pb-4 text-sm text-rose-700">
            {error}
          </p>
        ) : null}
      </Card>

      <Card>
        <CardHeader title="What goes out" />
        <ul className="space-y-3 px-4 pb-4 text-sm">
          <Channel
            icon={<BellRing size={17} />}
            title="Phone notification — weekdays, 10am"
            body="Each deal owner with deals that need an update gets one notification listing them. It reaches people who have turned on notifications in Settings."
            ready={pushReady}
            notReady="Phone notifications are not set up on the server."
          />
          <Channel
            icon={<Mail size={17} />}
            title="Email — Mondays, 9am"
            body="Each deal owner gets their own list; every admin gets a summary by owner."
            ready={emailReady}
            notReady="Email is not set up yet: it needs an email service key and a sending address in Vercel. Until then, only phone notifications go out."
          />
        </ul>
        <div className="border-t border-line px-4 py-3">
          <Button variant="secondary" onClick={test} disabled={testing}>
            {testing ? "Sending…" : "Send me a test"}
          </Button>
          <p className="mt-1.5 text-xs text-muted">
            Sends you, and only you, Monday&apos;s summary email and a phone
            notification now.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="If it went out now"
          action={
            total ? (
              <Link
                href="/pipeline?stale=1&scope=all"
                className="text-sm font-semibold text-brand-ink"
              >
                See the deals
              </Link>
            ) : null
          }
        />
        <div className="px-4 pb-4">
          {total ? (
            <>
              <p className="mb-2 text-sm text-muted">
                {total} {total === 1 ? "deal" : "deals"} across {owners.length}{" "}
                {owners.length === 1 ? "deal owner" : "deal owners"}.
              </p>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                {owners.map((o) => (
                  <li key={o.id} className="flex items-center gap-3 px-3 py-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{o.name}</span>
                    <span className="text-[12px] text-muted">
                      quietest {o.oldest} {o.oldest === 1 ? "day" : "days"}
                    </span>
                    <span className="tabular w-8 text-right font-semibold">{o.count}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">
              Nobody — every open deal has been updated in the last{" "}
              {staleAfterDays} {staleAfterDays === 1 ? "day" : "days"}.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}

function Channel({
  icon,
  title,
  body,
  ready,
  notReady,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  ready: boolean;
  notReady: string;
}) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 text-muted">{icon}</span>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="text-muted">{body}</p>
        <p
          className={
            ready
              ? "mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700"
              : "mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-amber-800"
          }
        >
          {ready ? <CheckCircle2 size={13} /> : <CircleAlert size={13} />}
          {ready ? "Switched on" : notReady}
        </p>
      </div>
    </li>
  );
}
