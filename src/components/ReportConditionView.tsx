import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  MapPin,
  RefreshCw,
  Send,
  Shield,
  Star,
  Upload,
} from 'lucide-react';
import { formatCategory } from '../domain/routing';
import type {
  AreaSafetyRating,
  ConditionReport,
  GeoIncidentPin,
  GraphSnapshot,
  IncidentPinCategory,
  ReportCategory,
} from '../domain/types';
import { api, ApiClientError, createUuidV4, type SessionInfo } from '../lib/api';

interface ReportConditionViewProps {
  graph: GraphSnapshot | null;
  session: SessionInfo;
  initialSegmentId: string | null;
  onSwitchPersona: (personaId: string) => Promise<void>;
  onOpenHelp: () => void;
  onConditionsUpdated: () => Promise<void>;
}

type ReportSubTab = 'rate_area' | 'upload_mishap' | 'corridor_condition';

export function ReportConditionView({
  graph,
  session,
  initialSegmentId,
  onSwitchPersona,
  onOpenHelp,
  onConditionsUpdated,
}: ReportConditionViewProps) {
  const [subTab, setSubTab] = useState<ReportSubTab>(
    initialSegmentId ? 'corridor_condition' : 'rate_area',
  );

  const uniqueSegments = useMemo(() => {
    if (!graph) return [];
    const seen: Record<string, boolean> = {};
    return graph.edges.filter((edge) => {
      if (seen[edge.segmentId]) return false;
      seen[edge.segmentId] = true;
      return true;
    });
  }, [graph]);

  const zones = useMemo(() => {
    if (!graph) {
      return [
        { zoneId: 'potheri-pilot', zoneName: 'Potheri / SRM KTR Pilot Corridor' },
        { zoneId: 'tambaram-pilot', zoneName: 'Tambaram Sanatorium Corridor' },
        { zoneId: 'guindy-adyar-pilot', zoneName: 'Guindy – Adyar Corridor' },
        { zoneId: 'velachery-omr-pilot', zoneName: 'Velachery – OMR Corridor' },
      ];
    }
    const map = new Map<string, string>();
    for (const n of graph.nodes) {
      if (!map.has(n.zoneId)) map.set(n.zoneId, n.zoneName);
    }
    return Array.from(map.entries()).map(([zoneId, zoneName]) => ({ zoneId, zoneName }));
  }, [graph]);

  // --- Tab 1: Post-Trip Area Safety Rating state ---
  const [ratingZoneId, setRatingZoneId] = useState<string>('potheri-pilot');
  const [ratingSegmentId, setRatingSegmentId] = useState<string>('');
  const [stars, setStars] = useState<number>(4);
  const [lightingStars, setLightingStars] = useState<number>(4);
  const [residentialPresence, setResidentialPresence] = useState<
    'strong_guards' | 'moderate_activity' | 'isolated'
  >('strong_guards');
  const [gatheringObserved, setGatheringObserved] = useState<boolean>(false);
  const [ratingComment, setRatingComment] = useState<string>('');
  const [ratingBusy, setRatingBusy] = useState<boolean>(false);
  const [ratingReceipt, setRatingReceipt] = useState<string | null>(null);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const [recentRatings, setRecentRatings] = useState<AreaSafetyRating[]>([]);

  // --- Tab 2: Upload Mishap / Geo-Pinned Vicinity Alert state ---
  const [mishapSegmentId, setMishapSegmentId] = useState<string>(initialSegmentId || 'SEG-P1-AD');
  const [mishapCategory, setMishapCategory] = useState<IncidentPinCategory>('late_night_gathering');
  const [mishapSeverity, setMishapSeverity] = useState<'advisory' | 'high_alert' | 'critical'>(
    'high_alert',
  );
  const [mishapTitle, setMishapTitle] = useState<string>('');
  const [mishapDescription, setMishapDescription] = useState<string>('');
  const [mishapActiveHours, setMishapActiveHours] = useState<string>('21:30 – 01:30 IST');
  const [attachmentMeta, setAttachmentMeta] = useState<{
    name: string;
    mime: string;
    size: number;
  } | null>(null);
  const [mishapBusy, setMishapBusy] = useState<boolean>(false);
  const [mishapReceipt, setMishapReceipt] = useState<string | null>(null);
  const [mishapError, setMishapError] = useState<string | null>(null);
  const [recentPins, setRecentPins] = useState<GeoIncidentPin[]>([]);

  // --- Tab 3: Existing Moderated Corridor Condition Report state ---
  const [segmentId, setSegmentId] = useState<string>(initialSegmentId || 'SEG-P1-SA');
  const [category, setCategory] = useState<ReportCategory>('lighting_fault');
  const [observedTimeOffset, setObservedTimeOffset] = useState<'now' | '15m' | '60m'>('now');
  const [note, setNote] = useState<string>('');
  const [draftIdempotencyKey, setDraftIdempotencyKey] = useState<string>(() => createUuidV4());

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ report: ConditionReport; replayed: boolean } | null>(
    null,
  );

  const [myReports, setMyReports] = useState<ConditionReport[]>([]);
  const [loadingMine, setLoadingMine] = useState<boolean>(false);
  const [mineError, setMineError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSegmentId) {
      setSegmentId(initialSegmentId);
      setMishapSegmentId(initialSegmentId);
      setSubTab('corridor_condition');
    }
  }, [initialSegmentId]);

  const loadCommunityData = useCallback(async () => {
    try {
      const [ratingsRes, mishapsRes] = await Promise.all([
        api.getAreaRatings(),
        api.getMishaps(),
      ]);
      setRecentRatings(ratingsRes.ratings);
      setRecentPins(mishapsRes.incidentPins);
    } catch {
      // Non-blocking
    }
  }, []);

  const loadMyReports = useCallback(async () => {
    if (!session.token) {
      setMyReports([]);
      return;
    }
    setLoadingMine(true);
    setMineError(null);
    try {
      const res = await api.getMyReports(session.token);
      setMyReports(res.reports);
    } catch (err: unknown) {
      setMineError(err instanceof Error ? err.message : 'Unable to load your reports.');
    } finally {
      setLoadingMine(false);
    }
  }, [session.token]);

  useEffect(() => {
    void loadCommunityData();
    void loadMyReports();
  }, [loadCommunityData, loadMyReports]);

  const handleSubmitRating = async (e: FormEvent) => {
    e.preventDefault();
    setRatingError(null);
    setRatingReceipt(null);
    if (ratingComment.trim().length < 4) {
      setRatingError('Please share a brief observation (at least 4 characters).');
      return;
    }

    setRatingBusy(true);
    try {
      const res = await api.submitAreaRating(
        {
          zoneId: ratingZoneId,
          segmentId: ratingSegmentId || null,
          stars,
          lightingStars,
          residentialPresence,
          gatheringObserved,
          comment: ratingComment.trim(),
        },
        session.token,
        createUuidV4(),
      );
      setRatingReceipt(
        `Area safety rating ${res.rating.ratingId} saved (${res.rating.stars}/5). Active corridor safety scores updated (Rev 1.${res.conditionRevision}).`,
      );
      setRatingComment('');
      await Promise.all([loadCommunityData(), onConditionsUpdated()]);
    } catch (err: unknown) {
      setRatingError(err instanceof Error ? err.message : 'Unable to save area rating.');
    } finally {
      setRatingBusy(false);
    }
  };

  const handleAttachmentChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setAttachmentMeta(null);
      return;
    }
    setAttachmentMeta({
      name: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
    });
  };

  const handleSubmitMishap = async (e: FormEvent) => {
    e.preventDefault();
    setMishapError(null);
    setMishapReceipt(null);
    if (mishapTitle.trim().length < 4 || mishapDescription.trim().length < 8) {
      setMishapError('Please enter a short headline and at least 8 characters describing the incident.');
      return;
    }

    const seg = uniqueSegments.find((s) => s.segmentId === mishapSegmentId);
    const pos = seg?.path[Math.floor(seg.path.length / 2)] ?? { lat: 12.8214, lng: 80.0458 };
    const zoneId = seg?.zoneId ?? 'potheri-pilot';

    setMishapBusy(true);
    try {
      const res = await api.submitMishap(
        {
          zoneId,
          segmentId: mishapSegmentId || null,
          category: mishapCategory,
          severity: mishapSeverity,
          title: mishapTitle.trim(),
          description: mishapDescription.trim(),
          position: pos,
          occurredAtUtc: new Date().toISOString(),
          activeHoursNote: mishapActiveHours.trim() || 'Observed after dark',
          attachmentName: attachmentMeta?.name ?? null,
          attachmentMime: attachmentMeta?.mime ?? null,
          attachmentSizeBytes: attachmentMeta?.size ?? null,
        },
        session.token,
        createUuidV4(),
      );
      setMishapReceipt(
        `Mishap ${res.mishap.mishapId} uploaded and geo-pinned on the Chennai map (${res.pin.pinId}). Future routes automatically factor this alert.`,
      );
      setMishapTitle('');
      setMishapDescription('');
      setAttachmentMeta(null);
      await Promise.all([loadCommunityData(), onConditionsUpdated()]);
    } catch (err: unknown) {
      setMishapError(err instanceof Error ? err.message : 'Unable to upload mishap report.');
    } finally {
      setMishapBusy(false);
    }
  };

  const handleSubmitCondition = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!session.token) {
      setSubmitError('Please switch to a Student or Moderator persona before submitting a report.');
      return;
    }
    if (note.trim().length < 6) {
      setSubmitError('Please enter at least 6 characters describing the path condition.');
      return;
    }

    const offsetMs =
      observedTimeOffset === 'now' ? 0 : observedTimeOffset === '15m' ? 15 * 60000 : 60 * 60000;
    const observedAtUtc = new Date(Date.now() - offsetMs).toISOString();

    setSubmitting(true);
    try {
      const res = await api.submitReport(
        {
          segmentId,
          category,
          observedAtUtc,
          note: note.trim(),
        },
        session.token,
        draftIdempotencyKey,
      );
      setReceipt(res);
      setNote('');
      setDraftIdempotencyKey(createUuidV4());
      await loadMyReports();
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setSubmitError(`${err.message} (${err.code})`);
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Could not submit condition report.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Sub-navigation Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 dark:border-white/[0.08] pb-3">
        <button
          type="button"
          onClick={() => setSubTab('rate_area')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            subTab === 'rate_area'
              ? 'bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950'
              : 'border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300'
          }`}
        >
          1. Post-Trip Area Safety Rating
        </button>
        <button
          type="button"
          onClick={() => setSubTab('upload_mishap')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            subTab === 'upload_mishap'
              ? 'bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950'
              : 'border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300'
          }`}
        >
          2. Upload Mishap / Pin Gathering Spot
        </button>
        <button
          type="button"
          onClick={() => setSubTab('corridor_condition')}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            subTab === 'corridor_condition'
              ? 'bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950'
              : 'border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300'
          }`}
        >
          3. Moderated Path Condition Report
        </button>
      </div>

      {/* SUB-TAB 1: POST-TRIP AREA SAFETY RATING */}
      {subTab === 'rate_area' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-5">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Rate Area Safety After Your Trip
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                Keep Chennai&apos;s active safety status current. Ratings immediately adjust route safety scores and highlight residential guard visibility.
              </p>
            </div>

            <form onSubmit={handleSubmitRating} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="rating-zone-select"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Chennai zone
                  </label>
                  <select
                    id="rating-zone-select"
                    value={ratingZoneId}
                    onChange={(e) => setRatingZoneId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    {zones.map((z) => (
                      <option key={z.zoneId} value={z.zoneId}>
                        {z.zoneName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="rating-segment-select"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Specific corridor (optional)
                  </label>
                  <select
                    id="rating-segment-select"
                    value={ratingSegmentId}
                    onChange={(e) => setRatingSegmentId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    <option value="">Entire zone</option>
                    {uniqueSegments
                      .filter((s) => s.zoneId === ratingZoneId)
                      .map((seg) => (
                        <option key={seg.segmentId} value={seg.segmentId}>
                          {seg.segmentId} — {seg.label}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Overall safety rating ({stars}/5)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setStars(n)}
                        aria-label={`Overall safety ${n} of 5`}
                        className={`p-1.5 rounded-lg border ${
                          n <= stars
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                            : 'border-zinc-200 dark:border-white/[0.08] text-zinc-400'
                        }`}
                      >
                        <Star className="w-4 h-4 fill-current" />
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Street lighting ({lightingStars}/5)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setLightingStars(n)}
                        aria-label={`Street lighting ${n} of 5`}
                        className={`p-1.5 rounded-lg border ${
                          n <= lightingStars
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                            : 'border-zinc-200 dark:border-white/[0.08] text-zinc-400'
                        }`}
                      >
                        <Star className="w-4 h-4 fill-current" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div>
                  <label
                    htmlFor="rating-res-presence"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Residential buildings &amp; security guards
                  </label>
                  <select
                    id="rating-res-presence"
                    value={residentialPresence}
                    onChange={(e) =>
                      setResidentialPresence(
                        e.target.value as 'strong_guards' | 'moderate_activity' | 'isolated',
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    <option value="strong_guards">Active residential societies &amp; gate guards</option>
                    <option value="moderate_activity">Moderate foot traffic / open shops</option>
                    <option value="isolated">Isolated stretch / shutters closed</option>
                  </select>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 pt-4">
                  <input
                    type="checkbox"
                    checked={gatheringObserved}
                    onChange={(e) => setGatheringObserved(e.target.checked)}
                    className="rounded border-zinc-300 text-amber-500 focus:ring-amber-500"
                  />
                  Late-night drinking / loitering group observed
                </label>
              </div>

              <div>
                <label
                  htmlFor="rating-comment-input"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Safety status note
                </label>
                <textarea
                  id="rating-comment-input"
                  rows={3}
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  placeholder="e.g., Well-lit residential stretch; 3 apartment security guards awake at 23:15 IST."
                  className="w-full px-3 py-2.5 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>

              {ratingError && (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {ratingError}
                </p>
              )}
              {ratingReceipt && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{ratingReceipt}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={ratingBusy}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-sm font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400"
                >
                  {ratingBusy ? 'Saving rating…' : 'Publish Area Safety Rating'}
                </button>
              </div>
            </form>
          </section>

          <section className="lg:col-span-5 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
              Latest Traveler Ratings ({recentRatings.length})
            </h2>
            <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07] text-xs">
              {recentRatings.slice(0, 6).map((r) => (
                <li key={r.ratingId} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {r.zoneId.replace('zone-', '').toUpperCase()}
                      {r.segmentId ? ` · ${r.segmentId}` : ''}
                    </span>
                    <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                      ★ {r.stars}.0/5
                    </span>
                  </div>
                  <p className="text-zinc-700 dark:text-zinc-300">{r.comment}</p>
                  <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    {r.residentialPresence.replace(/_/g, ' ')} · Lighting {r.lightingStars}/5
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* SUB-TAB 2: UPLOAD MISHAP / GEO-PINNED VICINITY ALERT */}
      {subTab === 'upload_mishap' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-5">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Upload Mishap or Geo-Pinned Alert
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                Report a mishap or geographically pin spots where groups gather late at night to drink or loiter. Routes immediately avoid newly pinned alerts.
              </p>
            </div>

            <form onSubmit={handleSubmitMishap} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="mishap-segment"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Corridor / location to pin
                  </label>
                  <select
                    id="mishap-segment"
                    value={mishapSegmentId}
                    onChange={(e) => setMishapSegmentId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    {uniqueSegments.map((seg) => (
                      <option key={seg.segmentId} value={seg.segmentId}>
                        {seg.segmentId} — {seg.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="mishap-category"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Alert / mishap category
                  </label>
                  <select
                    id="mishap-category"
                    value={mishapCategory}
                    onChange={(e) => setMishapCategory(e.target.value as IncidentPinCategory)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    <option value="late_night_gathering">Late-night drinking / loitering group</option>
                    <option value="harassment_stalking">Harassment / following incident</option>
                    <option value="theft_snatching">Chain / phone snatching mishap</option>
                    <option value="unsafe_lighting">Dark / broken streetlights</option>
                    <option value="medical_emergency">Medical / road mishap</option>
                    <option value="other_mishap">Other late-night mishap</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="mishap-severity"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Severity level
                  </label>
                  <select
                    id="mishap-severity"
                    value={mishapSeverity}
                    onChange={(e) =>
                      setMishapSeverity(e.target.value as 'advisory' | 'high_alert' | 'critical')
                    }
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  >
                    <option value="advisory">Advisory (caution)</option>
                    <option value="high_alert">High Alert (reroute recommended)</option>
                    <option value="critical">Critical (avoid immediately)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="mishap-hours"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Typical active hours
                  </label>
                  <input
                    id="mishap-hours"
                    type="text"
                    value={mishapActiveHours}
                    onChange={(e) => setMishapActiveHours(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="mishap-title"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Short pin headline
                </label>
                <input
                  id="mishap-title"
                  type="text"
                  value={mishapTitle}
                  onChange={(e) => setMishapTitle(e.target.value)}
                  placeholder="e.g., Late-night drinking group near unlit railway wall"
                  className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label
                  htmlFor="mishap-desc"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  What happened &amp; safer detour guidance
                </label>
                <textarea
                  id="mishap-desc"
                  rows={3}
                  value={mishapDescription}
                  onChange={(e) => setMishapDescription(e.target.value)}
                  placeholder="Describe the incident or recurring gathering so solo travelers can take the guarded residential road instead."
                  className="w-full px-3 py-2.5 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label
                  htmlFor="mishap-evidence"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Optional photo or voice-note evidence (metadata attached)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="mishap-evidence"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-white/[0.12] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Choose Photo / Audio File
                  </label>
                  <input
                    id="mishap-evidence"
                    type="file"
                    accept="image/*,audio/*"
                    onChange={handleAttachmentChange}
                    className="sr-only"
                  />
                  {attachmentMeta && (
                    <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
                      Attached: {attachmentMeta.name} ({Math.max(1, Math.round(attachmentMeta.size / 1024))} KB)
                    </span>
                  )}
                </div>
              </div>

              {mishapError && (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {mishapError}
                </p>
              )}
              {mishapReceipt && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{mishapReceipt}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={mishapBusy}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-500"
                >
                  <MapPin className="w-4 h-4" aria-hidden="true" />
                  {mishapBusy ? 'Pinning alert…' : 'Upload & Geo-Pin Alert'}
                </button>
              </div>
            </form>
          </section>

          <section className="lg:col-span-5 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
              Active Geo-Pinned Vicinity Alerts ({recentPins.length})
            </h2>
            <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07] text-xs">
              {recentPins.slice(0, 6).map((pin) => (
                <li key={pin.pinId} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                      {pin.title}
                    </span>
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        pin.severity === 'critical'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {pin.severity.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400">{pin.description}</p>
                  <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    {pin.activeHoursNote} · {pin.segmentId ?? pin.zoneId}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* SUB-TAB 3: EXISTING MODERATED CORRIDOR CONDITION REPORT */}
      {subTab === 'corridor_condition' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Submission Form */}
          <section
            aria-label="Submit a corridor condition report"
            className="lg:col-span-7 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-5"
          >
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Report a Path Condition
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                Pending reports stay private to you and the moderation queue. They only affect public routes once a moderator publishes a notice.
              </p>
            </div>

            {session.role === 'anonymous' ? (
              <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] space-y-4">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      Verified Student Sign-In Required for Reporting
                    </h2>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Route browsing is anonymous, while condition submissions require a verified campus account so receipts remain private and duplicate reports can be reviewed cleanly.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onSwitchPersona('student-a')}
                    className="min-h-[42px] px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors"
                  >
                    Sign in as Student A (Pilot Demo)
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSwitchPersona('student-b')}
                    className="min-h-[42px] px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.12] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
                  >
                    Sign in as Student B
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitCondition} className="space-y-4" noValidate>
                <div>
                  <label
                    htmlFor="report-segment-select"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Corridor segment (same ID as map &amp; planner)
                  </label>
                  <select
                    id="report-segment-select"
                    value={segmentId}
                    onChange={(e) => {
                      setSegmentId(e.target.value);
                      setDraftIdempotencyKey(createUuidV4());
                    }}
                    className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  >
                    {uniqueSegments.map((seg) => (
                      <option key={seg.segmentId} value={seg.segmentId}>
                        {seg.segmentId} — {seg.label} ({Number(seg.metres).toFixed(0)} m)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="report-category-select"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      Condition category
                    </label>
                    <select
                      id="report-category-select"
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value as ReportCategory);
                        setDraftIdempotencyKey(createUuidV4());
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      <option value="lighting_fault">Lighting fault</option>
                      <option value="obstruction">Obstruction / construction</option>
                      <option value="damaged_path">Damaged footpath / flooding</option>
                      <option value="perceived_isolation">Perceived isolation / unlit stretch</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-time-select"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      When observed
                    </label>
                    <select
                      id="report-time-select"
                      value={observedTimeOffset}
                      onChange={(e) =>
                        setObservedTimeOffset(e.target.value as 'now' | '15m' | '60m')
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      <option value="now">Just now</option>
                      <option value="15m">About 15 minutes ago</option>
                      <option value="60m">About 1 hour ago</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="report-note-input"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                  >
                    Observed physical condition (avoid naming individuals)
                  </label>
                  <textarea
                    id="report-note-input"
                    rows={3}
                    value={note}
                    onChange={(e) => {
                      setNote(e.target.value);
                      setDraftIdempotencyKey(createUuidV4());
                    }}
                    placeholder="e.g. Two overhead LEDs near the academic spine curve are out; footpath curb has standing water."
                    className="w-full px-3 py-2.5 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  />
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{submitError}</span>
                  </div>
                )}

                {receipt && (
                  <div
                    role="status"
                    data-testid="report-receipt-banner"
                    className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 space-y-1"
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Private receipt created ({receipt.report.reportId})
                    </p>
                    <p>
                      Segment {receipt.report.segmentId} · Status: {receipt.report.state} · Not visible on public routes until reviewed by a moderator.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    Idempotency protected · Submitting as {session.displayLabel}
                  </span>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 disabled:opacity-60 transition-colors"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    {submitting ? 'Submitting…' : 'Submit Private Report'}
                  </button>
                </div>
              </form>
            )}

            {/* Sensitive Incident Separate Channel */}
            <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-zinc-950 dark:text-zinc-100 flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
                  Sensitive incidents &amp; urgent safety concerns
                </h2>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Do not enter personal accusations or sensitive incident details here. Use the verified support directory directly.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenHelp}
                className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline whitespace-nowrap shrink-0"
              >
                Open Help Directory
              </button>
            </div>
          </section>

          {/* Right: Caller's Private Receipts Only */}
          <section
            aria-label="My private report receipts"
            className="lg:col-span-5 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-white/[0.08] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
                  My Private Receipts
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Visible only to {session.role === 'anonymous' ? 'signed-in members' : session.displayLabel}
                </p>
              </div>
              {session.token && (
                <button
                  type="button"
                  onClick={() => void loadMyReports()}
                  aria-label="Refresh my reports"
                  className="p-2 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {session.role === 'anonymous' && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-6 text-center">
                Sign in as Student A or Student B to inspect isolated private report receipts.
              </p>
            )}

            {session.role !== 'anonymous' && loadingMine && (
              <div className="space-y-2.5">
                <div className="h-16 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
                <div className="h-16 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
              </div>
            )}

            {mineError && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {mineError}
              </p>
            )}

            {session.role !== 'anonymous' && !loadingMine && myReports.length === 0 && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-6 text-center">
                No reports submitted under {session.displayLabel} yet.
              </p>
            )}

            {myReports.length > 0 && (
              <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07]" data-testid="my-reports-list">
                {myReports.map((r) => (
                  <li key={r.reportId} className="py-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-zinc-950 dark:text-zinc-50">
                        {r.reportId} · {r.segmentId}
                      </span>
                      <span
                        className={`text-xs font-medium capitalize ${
                          r.state === 'pending'
                            ? 'text-amber-700 dark:text-amber-400'
                            : r.state === 'linked'
                              ? 'text-amber-600 dark:text-amber-300'
                              : r.state === 'resolved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-zinc-500'
                        }`}
                      >
                        {r.state}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-700 dark:text-zinc-300">{r.note}</p>
                    <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      {formatCategory(r.category)} · v{r.version} · {r.createdAtUtc.slice(0, 16).replace('T', ' ')} UTC
                    </p>
                    {r.reviewerReason && (
                      <p className="text-[11px] text-zinc-600 dark:text-zinc-400 pt-0.5">
                        Review note: {r.reviewerReason}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
