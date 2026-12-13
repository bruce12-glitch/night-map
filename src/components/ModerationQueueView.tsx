import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Link2,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatCategory } from '../domain/routing';
import type { ConditionReport, CorridorNotice } from '../domain/types';
import {
  api,
  ApiClientError,
  createUuidV4,
  type ModeratorQueueResponse,
  type SessionInfo,
} from '../lib/api';

interface ModerationQueueViewProps {
  session: SessionInfo;
  onSwitchPersona: (personaId: string) => Promise<void>;
  onConditionsUpdated: () => Promise<void>;
}

export function ModerationQueueView({
  session,
  onSwitchPersona,
  onConditionsUpdated,
}: ModerationQueueViewProps) {
  const [queue, setQueue] = useState<ModeratorQueueResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [expiryHoursByReport, setExpiryHoursByReport] = useState<Record<string, number>>({});
  const [reasonByReport, setReasonByReport] = useState<Record<string, string>>({});

  const loadQueue = useCallback(async () => {
    if (!session.token || session.role !== 'moderator') {
      setQueue(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.getModerationQueue(session.token);
      setQueue(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load moderation queue.');
    } finally {
      setLoading(false);
    }
  }, [session.token, session.role]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleReviewAction = async (
    report: ConditionReport,
    action: 'publish_notice' | 'link_notice' | 'dismiss',
    existingNoticeId?: string,
  ) => {
    if (!session.token) return;
    setBusyId(report.reportId);
    setConflictBanner(null);
    setActionBanner(null);

    const reason =
      reasonByReport[report.reportId]?.trim() ||
      (action === 'publish_notice'
        ? 'Verified report; published active corridor notice.'
        : action === 'link_notice'
          ? 'Linked duplicate report to existing active corridor notice.'
          : 'Dismissed after review.');

    try {
      const res = await api.reviewReport(
        report.reportId,
        {
          expectedVersion: report.version,
          action,
          reason,
          noticeSummary: action === 'publish_notice' ? report.note : undefined,
          expiresInHours: action === 'publish_notice' ? expiryHoursByReport[report.reportId] ?? 24 : undefined,
          existingNoticeId,
        },
        session.token,
        createUuidV4(),
      );

      setActionBanner(
        action === 'publish_notice'
          ? `Published notice on ${report.segmentId} (Condition Revision ${res.conditionRevision}). Route comparisons now include this advisory.`
          : action === 'link_notice'
            ? `Linked ${report.reportId} to existing notice ${existingNoticeId}.`
            : `Dismissed report ${report.reportId}.`,
      );
      await loadQueue();
      await onConditionsUpdated();
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 409) {
        setConflictBanner(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Moderation action failed.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdrawNotice = async (notice: CorridorNotice) => {
    if (!session.token) return;
    setBusyId(notice.noticeId);
    setConflictBanner(null);
    setActionBanner(null);
    try {
      const res = await api.withdrawNotice(
        notice.noticeId,
        'Condition resolved and verified clear.',
        session.token,
        createUuidV4(),
      );
      setActionBanner(
        `Resolved notice on ${notice.segmentId} (Condition Revision ${res.conditionRevision}). Route explanations have been updated.`,
      );
      await loadQueue();
      await onConditionsUpdated();
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 409) {
        setConflictBanner(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Could not withdraw notice.');
      }
    } finally {
      setBusyId(null);
    }
  };

  if (session.role !== 'moderator') {
    return (
      <div className="max-w-2xl mx-auto bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="font-display text-lg font-semibold text-zinc-950 dark:text-zinc-50">
              Moderator Access Required
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              You are currently browsing as{' '}
              <strong className="font-medium text-zinc-950 dark:text-zinc-100">
                {session.displayLabel}
              </strong>
              . Server-side role checks restrict the moderation queue and notice publication to authorized reviewers.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => void onSwitchPersona('moderator-1')}
            className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors"
          >
            Switch to Moderator 1 (Lead Reviewer)
          </button>
          <button
            type="button"
            onClick={() => void onSwitchPersona('moderator-2')}
            className="min-h-[44px] px-4 py-2 text-xs font-medium rounded-xl border border-zinc-200 dark:border-white/[0.12] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
          >
            Switch to Moderator 2 (Backup Rota)
          </button>
        </div>
      </div>
    );
  }

  const activeNotices = (queue?.notices ?? []).filter((n) => n.status === 'active');

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header & Summary Metrics */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Moderation Queue &amp; Notice Lifecycle
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Every decision executes atomically with optimistic version checks, condition revision increments, and append-only audit logging.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadQueue()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Reload queue
        </button>
      </div>

      {/* Unified Hairline KPI Strip (No floating stat cards) */}
      <div className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-zinc-200 dark:divide-white/[0.07]">
        <div className="p-4 sm:p-5">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Pending reports</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50 mt-1">
            {queue?.pendingReports.length ?? 0}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Oldest pending age</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50 mt-1">
            {queue?.oldestPendingAgeMinutes != null ? `${queue.oldestPendingAgeMinutes} min` : 'Clear'}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Active public notices</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {activeNotices.length}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Condition revision</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50 mt-1">
            Rev {queue?.conditionRevision ?? 1}
          </p>
        </div>
      </div>

      {conflictBanner && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 flex items-center justify-between gap-4 text-xs text-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>{conflictBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setConflictBanner(null);
              void loadQueue();
            }}
            className="px-3 py-1.5 font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-500 whitespace-nowrap"
          >
            Reload latest state
          </button>
        </div>
      )}

      {actionBanner && (
        <div
          role="status"
          data-testid="moderation-status-banner"
          className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{actionBanner}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Pending Reports Column */}
        <section
          aria-label="Pending reports queue"
          className="lg:col-span-7 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 border-b border-zinc-200 dark:border-white/[0.07] pb-3">
            Pending Student Reports
          </h2>

          {loading && <div className="h-32 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />}

          {!loading && (queue?.pendingReports.length ?? 0) === 0 && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400 py-8 text-center">
              All incoming reports have been reviewed.
            </p>
          )}

          <div className="divide-y divide-zinc-200 dark:divide-white/[0.07]" data-testid="pending-reports-list">
            {(queue?.pendingReports ?? []).map((rpt) => {
              const matchingNotice = activeNotices.find((n) => n.segmentId === rpt.segmentId);
              const isBusy = busyId === rpt.reportId;

              return (
                <article
                  key={rpt.reportId}
                  className="py-4 first:pt-0 last:pb-0 space-y-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 font-mono">
                      {rpt.segmentId} · {formatCategory(rpt.category)}
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      {rpt.reportId} · v{rpt.version} · {rpt.createdAtUtc.slice(11, 16)} UTC
                    </span>
                  </div>

                  <p className="text-sm text-zinc-800 dark:text-zinc-200">{rpt.note}</p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`reason-${rpt.reportId}`}
                        className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                      >
                        Reviewer audit reason
                      </label>
                      <input
                        id={`reason-${rpt.reportId}`}
                        type="text"
                        value={reasonByReport[rpt.reportId] ?? ''}
                        onChange={(e) =>
                          setReasonByReport((prev) => ({
                            ...prev,
                            [rpt.reportId]: e.target.value,
                          }))
                        }
                        placeholder="Verified on evening corridor check"
                        className="w-full min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`expiry-${rpt.reportId}`}
                        className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                      >
                        Notice validity
                      </label>
                      <select
                        id={`expiry-${rpt.reportId}`}
                        value={expiryHoursByReport[rpt.reportId] ?? 24}
                        onChange={(e) =>
                          setExpiryHoursByReport((prev) => ({
                            ...prev,
                            [rpt.reportId]: Number(e.target.value),
                          }))
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                      >
                        <option value={6}>6 hours</option>
                        <option value={24}>24 hours</option>
                        <option value={72}>72 hours</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReviewAction(rpt, 'publish_notice')}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 disabled:opacity-60 transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Approve &amp; Publish Notice
                    </button>

                    {matchingNotice && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleReviewAction(rpt, 'link_notice', matchingNotice.noticeId)
                        }
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-amber-400 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                      >
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Link to {matchingNotice.noticeId}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReviewAction(rpt, 'dismiss')}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.12] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      Dismiss
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Published Public Notices & Resolution */}
        <section
          aria-label="Published corridor notices"
          className="lg:col-span-5 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 border-b border-zinc-200 dark:border-white/[0.07] pb-3">
            Public Corridor Notices
          </h2>

          <div className="divide-y divide-zinc-200 dark:divide-white/[0.07]" data-testid="published-notices-list">
            {(queue?.notices ?? []).map((notice) => {
              const isActive = notice.status === 'active';
              return (
                <article
                  key={notice.noticeId}
                  className="py-4 first:pt-0 last:pb-0 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-zinc-950 dark:text-zinc-50">
                      {notice.segmentId} · {formatCategory(notice.category)}
                    </span>
                    <span
                      className={`text-xs font-medium capitalize ${
                        isActive
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {isActive ? 'Active' : 'Resolved'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {notice.summary}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    Expires {notice.expiresAtUtc.slice(0, 16).replace('T', ' ')} UTC ·{' '}
                    {notice.linkedReportCount} linked report(s)
                  </p>
                  {isActive && (
                    <button
                      type="button"
                      disabled={busyId === notice.noticeId}
                      onClick={() => void handleWithdrawNotice(notice)}
                      className="mt-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors"
                    >
                      Resolve &amp; Withdraw Notice
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </div>

      {/* Immutable Audit Trail */}
      {queue && queue.recentAuditEvents.length > 0 && (
        <section
          aria-label="Audit trail"
          className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-3"
        >
          <h2 className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            Append-Only Audit Trail (UTC)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400">
                  <th className="py-2 pr-4 font-medium">Timestamp (UTC)</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 pr-4 font-medium">Resource</th>
                  <th className="py-2 pr-4 font-medium">Actor</th>
                  <th className="py-2 font-medium">Trace ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.05] font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                {queue.recentAuditEvents.slice(0, 10).map((ev) => (
                  <tr key={ev.auditId}>
                    <td className="py-2.5 pr-4 whitespace-nowrap">{ev.timestampUtc.slice(0, 19).replace('T', ' ')}Z</td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">{ev.action}</td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">{ev.resourceId}</td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">{ev.actorRole}</td>
                    <td className="py-2.5 whitespace-nowrap text-zinc-500">{ev.traceId.slice(0, 8)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
