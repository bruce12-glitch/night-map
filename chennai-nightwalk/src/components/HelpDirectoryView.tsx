import { useEffect, useState } from 'react';
import { AlertCircle, Clock, MapPin, Phone, ShieldAlert } from 'lucide-react';
import type { HelpPoint } from '../domain/types';
import { api } from '../lib/api';

export function HelpDirectoryView() {
  const [helpPoints, setHelpPoints] = useState<HelpPoint[]>([]);
  const [disclaimer, setDisclaimer] = useState<string>('');
  const [lastCheckedAt, setLastCheckedAt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api
      .getHelp(controller.signal)
      .then((res) => {
        setHelpPoints(res.helpPoints);
        setDisclaimer(res.disclaimer);
        setLastCheckedAt(res.lastCheckedAtUtc);
        setError(null);
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load help directory.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          Verified Help &amp; Support Directory
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
          Tap a phone number directly to open your device dialler. Directory last reviewed{' '}
          <span className="font-mono tabular-nums">{lastCheckedAt ? lastCheckedAt.slice(0, 10) : '—'}</span>.
        </p>
      </div>

      {/* Explicit non-dispatch & AUP clarity callout */}
      <section
        aria-label="Important emergency notice"
        className="rounded-2xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-5 flex items-start gap-3"
      >
        <ShieldAlert
          className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <h2 className="font-display text-sm font-semibold text-rose-950 dark:text-rose-100">
            Reports do not dispatch emergency assistance
          </h2>
          <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
            {disclaimer ||
              'Condition reports entered in this app go to a student review queue to update map advisories. Chennai NightWalk is a pedestrian planning tool and does not dispatch security or emergency responders. For immediate help, call a verified contact below directly.'}
          </p>
        </div>
      </section>

      {loading && (
        <div className="space-y-3" aria-label="Loading help contacts">
          <div className="h-28 rounded-2xl bg-zinc-200/70 dark:bg-white/[0.04] animate-pulse" />
          <div className="h-28 rounded-2xl bg-zinc-200/70 dark:bg-white/[0.04] animate-pulse" />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && (
        <div className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl divide-y divide-zinc-200 dark:divide-white/[0.07]">
          {helpPoints.map((hp) => (
            <article
              key={hp.id}
              className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
                    {hp.label}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {hp.tamilLabel} · {hp.zoneName} ·{' '}
                    {hp.isSyntheticPilot ? 'Synthetic pilot placeholder' : 'Public helpline'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                    {hp.staffedHours}
                  </span>
                  <span className="font-mono tabular-nums">
                    Verified {hp.verifiedDateUtc.slice(0, 10)} · Next review{' '}
                    {hp.reviewDueDateUtc.slice(0, 10)}
                  </span>
                </div>

                <p className="text-xs text-zinc-700 dark:text-zinc-300 flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-zinc-400" aria-hidden="true" />
                  <span>{hp.directions}</span>
                </p>

                <p className="text-[11px] text-zinc-500 dark:text-zinc-500">{hp.note}</p>
              </div>

              <a
                href={`tel:${hp.phoneDial}`}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold font-mono tabular-nums rounded-xl bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Phone className="w-4 h-4" aria-hidden="true" />
                Call {hp.phoneDisplay}
              </a>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
