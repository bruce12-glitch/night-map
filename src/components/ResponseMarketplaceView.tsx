import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  PhoneCall,
  Plus,
  Radio,
  Shield,
  ShieldCheck,
  Store,
  Train,
} from 'lucide-react';
import type {
  GraphSnapshot,
  MarketplaceDispatch,
  MarketplaceResponder,
  ResponderTier,
} from '../domain/types';
import { api, ApiClientError, createUuidV4, type SessionInfo } from '../lib/api';

interface ResponseMarketplaceViewProps {
  graph: GraphSnapshot | null;
  session: SessionInfo;
  onOpenSafeWalk: () => void;
  onOpenHelp: () => void;
}

const TIER_META: Record<
  ResponderTier,
  { label: string; short: string; icon: typeof Shield }
> = {
  police: { label: 'Police Patrols', short: 'Police', icon: Shield },
  transit_security: { label: 'Transit Security', short: 'Transit', icon: Train },
  shopkeeper_guard: { label: 'Shopkeepers & Residential Guards', short: 'Safe Haven', icon: Store },
};

export function ResponseMarketplaceView({
  graph,
  session,
  onOpenSafeWalk,
  onOpenHelp,
}: ResponseMarketplaceViewProps) {
  const [responders, setResponders] = useState<MarketplaceResponder[]>([]);
  const [dispatches, setDispatches] = useState<MarketplaceDispatch[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tierFilter, setTierFilter] = useState<'all' | ResponderTier>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [urgency, setUrgency] = useState<'safe_haven_checkin' | 'escort_request' | 'urgent_sos'>(
    'safe_haven_checkin',
  );
  const [dispatchNote, setDispatchNote] = useState<string>('');
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [dispatchReceipt, setDispatchReceipt] = useState<MarketplaceDispatch | null>(null);

  // Enroll new neighborhood shopkeeper / residential security guard post
  const [showEnrollForm, setShowEnrollForm] = useState<boolean>(false);
  const [enrollTier, setEnrollTier] = useState<ResponderTier>('shopkeeper_guard');
  const [enrollZoneId, setEnrollZoneId] = useState<string>('potheri-pilot');
  const [enrollName, setEnrollName] = useState<string>('');
  const [enrollRoleTitle, setEnrollRoleTitle] = useState<string>(
    '24/7 Pharmacy / Residential Entrance Guard',
  );
  const [enrollHours, setEnrollHours] = useState<string>('24x7 (Night Security Desk)');
  const [enrollPhone, setEnrollPhone] = useState<string>('+91 44 2745 0900');
  const [enrollBusy, setEnrollBusy] = useState<boolean>(false);
  const [enrollSuccess, setEnrollSuccess] = useState<string | null>(null);

  const loadMarketplace = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getMarketplace();
      setResponders(res.responders);
      setDispatches(res.dispatches);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Emergency Response Marketplace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMarketplace();
  }, [loadMarketplace]);

  const zones = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of responders) {
      if (!map.has(r.zoneId)) map.set(r.zoneId, r.zoneName);
    }
    if (graph) {
      for (const n of graph.nodes) {
        if (!map.has(n.zoneId)) map.set(n.zoneId, n.zoneName);
      }
    }
    return Array.from(map.entries()).map(([zoneId, zoneName]) => ({ zoneId, zoneName }));
  }, [responders, graph]);

  const filteredResponders = useMemo(() => {
    return responders.filter((r) => {
      if (tierFilter !== 'all' && r.tier !== tierFilter) return false;
      if (zoneFilter !== 'all' && r.zoneId !== zoneFilter) return false;
      return true;
    });
  }, [responders, tierFilter, zoneFilter]);

  const tierCounts = useMemo(() => {
    return {
      police: responders.filter((r) => r.tier === 'police').length,
      transit_security: responders.filter((r) => r.tier === 'transit_security').length,
      shopkeeper_guard: responders.filter((r) => r.tier === 'shopkeeper_guard').length,
    };
  }, [responders]);

  const handleDispatch = async (responder: MarketplaceResponder) => {
    setDispatchingId(responder.responderId);
    setErrorMsg(null);
    try {
      const res = await api.dispatchResponder(
        {
          responderId: responder.responderId,
          urgency,
          note:
            dispatchNote.trim() ||
            `Requesting ${urgency.replace(/_/g, ' ')} near ${responder.zoneName}.`,
        },
        session.token,
        createUuidV4(),
      );
      setDispatchReceipt(res.dispatch);
      setDispatchNote('');
      await loadMarketplace();
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setErrorMsg(`${err.message} (${err.code})`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to send dispatch request.');
      }
    } finally {
      setDispatchingId(null);
    }
  };

  const handleEnroll = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setEnrollSuccess(null);
    if (enrollName.trim().length < 3) {
      setErrorMsg('Please enter the shop, apartment gate, or patrol desk name.');
      return;
    }
    const zoneMatch = zones.find((z) => z.zoneId === enrollZoneId);
    const anchorNode = graph?.nodes.find((n) => n.zoneId === enrollZoneId);
    const pos = anchorNode?.position ?? { lat: 12.8231, lng: 80.0444 };

    setEnrollBusy(true);
    try {
      const res = await api.enrollResponder(
        {
          tier: enrollTier,
          zoneId: enrollZoneId,
          zoneName: zoneMatch?.zoneName ?? 'Chennai Pilot Zone',
          name: enrollName.trim(),
          roleTitle: enrollRoleTitle.trim(),
          openHours: enrollHours.trim(),
          phoneDisplay: enrollPhone.trim(),
          capabilities: [
            'Well-lit Safe Haven Waiting Area',
            'Night Watch / CCTV Entrance',
            'Direct Police 112 Escalation',
          ],
          position: pos,
        },
        session.token,
        createUuidV4(),
      );
      setEnrollSuccess(`${res.responder.name} joined the Emergency Response Marketplace.`);
      setEnrollName('');
      setShowEnrollForm(false);
      await loadMarketplace();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to enroll responder.');
    } finally {
      setEnrollBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header Band */}
      <section className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-zinc-200 dark:border-white/[0.08]">
        <div className="space-y-1 max-w-2xl">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Emergency Response Marketplace
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Three-tier local safety network uniting <strong className="text-zinc-900 dark:text-zinc-200">Police Patrols</strong>,{' '}
            <strong className="text-zinc-900 dark:text-zinc-200">Transit Security</strong>, and{' '}
            <strong className="text-zinc-900 dark:text-zinc-200">Verified Nearby Shopkeepers &amp; Residential Guards</strong> for rapid late-night assistance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEnrollForm((prev) => !prev)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {showEnrollForm ? 'Close Enrollment' : 'Enroll Shop / Guard Post'}
          </button>
          <button
            type="button"
            onClick={onOpenSafeWalk}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-white/[0.12] text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
          >
            <Radio className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
            Live SafeWalk
          </button>
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {enrollSuccess && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{enrollSuccess}</span>
        </div>
      )}

      {/* Collapsible Enrollment Form */}
      {showEnrollForm && (
        <form
          onSubmit={handleEnroll}
          className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-amber-500" aria-hidden="true" />
            Enroll a Safe-Haven Shopkeeper, Residential Guard Gate, or Security Desk
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="enroll-tier"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
              >
                Responder tier
              </label>
              <select
                id="enroll-tier"
                value={enrollTier}
                onChange={(e) => setEnrollTier(e.target.value as ResponderTier)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-950 dark:text-zinc-100"
              >
                <option value="shopkeeper_guard">Nearby Shopkeeper / Residential Guard</option>
                <option value="transit_security">Transit Security Post</option>
                <option value="police">Police Patrol / Beat Booth</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="enroll-zone"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
              >
                Chennai zone
              </label>
              <select
                id="enroll-zone"
                value={enrollZoneId}
                onChange={(e) => setEnrollZoneId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-950 dark:text-zinc-100"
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
                htmlFor="enroll-phone"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
              >
                Direct contact phone
              </label>
              <input
                id="enroll-phone"
                type="tel"
                value={enrollPhone}
                onChange={(e) => setEnrollPhone(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-sm font-mono rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label
                htmlFor="enroll-name"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
              >
                Shop, residential society gate, or station name
              </label>
              <input
                id="enroll-name"
                type="text"
                value={enrollName}
                onChange={(e) => setEnrollName(e.target.value)}
                placeholder="e.g. Sri Murugan 24/7 Medicals or Green Acres Residency Gate 1"
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-950 dark:text-zinc-100"
              />
            </div>
            <div>
              <label
                htmlFor="enroll-hours"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
              >
                Staffed hours
              </label>
              <input
                id="enroll-hours"
                type="text"
                value={enrollHours}
                onChange={(e) => setEnrollHours(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={enrollBusy}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400"
            >
              {enrollBusy ? 'Enrolling…' : 'Register Safe-Haven Responder'}
            </button>
          </div>
        </form>
      )}

      {/* Main 12-Col Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 Cols: Responder Directory */}
        <section
          aria-label="Available local emergency responders"
          className="lg:col-span-8 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-5"
        >
          {/* Tier Filter & Request Context */}
          <div className="space-y-4 pb-4 border-b border-zinc-200 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setTierFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    tierFilter === 'all'
                      ? 'bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 border-transparent'
                      : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  All ({responders.length})
                </button>
                {(['police', 'transit_security', 'shopkeeper_guard'] as ResponderTier[]).map(
                  (tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setTierFilter(tier)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        tierFilter === tier
                          ? 'bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 border-transparent'
                          : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {TIER_META[tier].short} ({tierCounts[tier]})
                    </button>
                  ),
                )}
              </div>

              <select
                aria-label="Filter responders by zone"
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                className="min-h-[36px] px-2.5 py-1 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
              >
                <option value="all">All Chennai Zones</option>
                {zones.map((z) => (
                  <option key={z.zoneId} value={z.zoneId}>
                    {z.zoneName}
                  </option>
                ))}
              </select>
            </div>

            {/* Dispatch Request Type & Note */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <select
                aria-label="Assistance urgency level"
                value={urgency}
                onChange={(e) =>
                  setUrgency(
                    e.target.value as 'safe_haven_checkin' | 'escort_request' | 'urgent_sos',
                  )
                }
                className="sm:col-span-4 min-h-[40px] px-3 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
              >
                <option value="safe_haven_checkin">Safe-Haven Check-In</option>
                <option value="escort_request">Walk / Gate Escort Request</option>
                <option value="urgent_sos">Urgent SOS Dispatch</option>
              </select>
              <input
                type="text"
                value={dispatchNote}
                onChange={(e) => setDispatchNote(e.target.value)}
                placeholder="Optional note (e.g., waiting near bus stop wearing blue backpack)"
                className="sm:col-span-8 min-h-[40px] px-3 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          {dispatchReceipt && (
            <div
              role="status"
              data-testid="dispatch-confirmation-banner"
              className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 space-y-1"
            >
              <p className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                Request {dispatchReceipt.dispatchId} acknowledged by {dispatchReceipt.responderName}
              </p>
              <p className="font-mono">
                Status: {dispatchReceipt.status.replace(/_/g, ' ')} · Estimated ETA:{' '}
                {dispatchReceipt.etaMinutes} min
              </p>
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              <div className="h-20 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
              <div className="h-20 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
            </div>
          ) : (
            <ul
              className="divide-y divide-zinc-200 dark:divide-white/[0.08]"
              data-testid="marketplace-responders-list"
            >
              {filteredResponders.map((resp) => {
                const TierIcon = TIER_META[resp.tier].icon;
                return (
                  <li key={resp.responderId} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <TierIcon
                            className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                          <h3 className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                            {resp.name}
                          </h3>
                          <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                            · {resp.zoneName}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400">
                          {resp.roleTitle} · <span className="text-emerald-700 dark:text-emerald-400 font-medium">{resp.verifiedBadge}</span>
                        </p>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center justify-end gap-1">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          ETA {resp.responseEtaMinutes} min
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{resp.openHours}</p>
                      </div>
                    </div>

                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Capabilities: {resp.capabilities.join(' · ')}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <a
                        href={`tel:${resp.phoneDial}`}
                        className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-zinc-700 dark:text-zinc-300 hover:text-amber-600 dark:hover:text-amber-400"
                      >
                        <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                        Call {resp.phoneDisplay}
                      </a>

                      <button
                        type="button"
                        disabled={dispatchingId === resp.responderId}
                        onClick={() => void handleDispatch(resp)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400 disabled:opacity-60 transition-colors"
                      >
                        {dispatchingId === resp.responderId
                          ? 'Dispatching…'
                          : 'Request Safe-Haven / Dispatch'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right 4 Cols: Active Dispatches & Small-City Residential Model */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              Active Dispatches ({dispatches.length})
            </h2>

            {dispatches.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4">
                No active requests yet. Tap any nearby Police patrol, Transit Security booth, or Verified Shopkeeper to request a check-in or escort.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07] text-xs">
                {dispatches.slice(0, 6).map((d) => (
                  <li key={d.dispatchId} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                        {d.responderName}
                      </span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        ETA {d.etaMinutes}m
                      </span>
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">{d.note}</p>
                    <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      {d.dispatchId} · {d.urgency.replace(/_/g, ' ')} · {d.status.replace(/_/g, ' ')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-2.5 text-xs text-zinc-600 dark:text-zinc-400">
            <h2 className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Why Residential Guards &amp; Shopkeepers?
            </h2>
            <p className="leading-relaxed">
              In Chennai suburbs and smaller Indian cities, retail shutters close by 21:30–22:00. Apartment complex entrance guards, 24/7 pharmacies, and transit booths remain staffed all night and can shelter a traveler while police patrols arrive.
            </p>
            <button
              type="button"
              onClick={onOpenHelp}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline pt-1"
            >
              View 24/7 Public Helplines (112 / 181) →
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
