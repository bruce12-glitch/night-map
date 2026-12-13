import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import { buildProviderHandoff, type ProviderId } from '../domain/providers';
import type { GraphSnapshot, LatLng, PickupPoint, VehicleType } from '../domain/types';
import { api } from '../lib/api';

interface RideHandoffViewProps {
  graph: GraphSnapshot | null;
  initialPickup: PickupPoint | null;
  initialDestinationLabel: string;
  initialDestinationPos: LatLng | null;
  authToken: string | null;
  onOpenHelp: () => void;
}

const SAMPLE_DESTINATIONS: Array<{
  id: string;
  label: string;
  addressLine1: string;
  position: LatLng;
  inSurveyedCoverage: boolean;
}> = [
  {
    id: 'dest-potheri-d',
    label: 'Node D · Hostel & Rail Overbridge (Pilot)',
    addressLine1: 'Potheri Rail Overbridge & Hostel Exit, Chennai 603203',
    position: { lat: 12.8271, lng: 80.0492 },
    inSurveyedCoverage: true,
  },
  {
    id: 'dest-tambaram-tamil',
    label: 'Tambaram Station (Tamil + & Encoding Check)',
    addressLine1: 'தாம்பரம் ரயில் நிலையம் & West Bus Stand, Tambaram, Chennai',
    position: { lat: 12.9258, lng: 80.1182 },
    inSurveyedCoverage: true,
  },
  {
    id: 'dest-guindy-metro',
    label: 'Guindy Metro South Concourse',
    addressLine1: 'Guindy Metro South Concourse, GST Road, Chennai 600032',
    position: { lat: 13.0087, lng: 80.2128 },
    inSurveyedCoverage: true,
  },
  {
    id: 'dest-tnagar-outside',
    label: 'T. Nagar Pondy Bazaar (Outside Surveyed Corridors)',
    addressLine1: 'Pondy Bazaar & Sir Thyagaraya Road, T. Nagar, Chennai 600017',
    position: { lat: 13.0418, lng: 80.2341 },
    inSurveyedCoverage: false,
  },
];

export function RideHandoffView({
  graph,
  initialPickup,
  initialDestinationLabel,
  initialDestinationPos,
  authToken,
  onOpenHelp,
}: RideHandoffViewProps) {
  const pickups = graph?.pickupPoints ?? [];
  const [selectedPickupId, setSelectedPickupId] = useState<string>(
    initialPickup?.id ?? pickups[0]?.id ?? 'pickup-P1',
  );
  const [vehicleFilter, setVehicleFilter] = useState<VehicleType>('auto');
  const [destPresetId, setDestPresetId] = useState<string>(
    initialDestinationPos ? 'custom-from-planner' : SAMPLE_DESTINATIONS[0].id,
  );
  const [customAddress, setCustomAddress] = useState<string>(
    initialDestinationLabel || SAMPLE_DESTINATIONS[0].addressLine1,
  );
  const [customPos, setCustomPos] = useState<LatLng>(
    initialDestinationPos || SAMPLE_DESTINATIONS[0].position,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [handoffLog, setHandoffLog] = useState<string | null>(null);

  const selectedPickup = useMemo(
    () => pickups.find((p) => p.id === selectedPickupId) ?? pickups[0] ?? null,
    [pickups, selectedPickupId],
  );

  const activeDestination = useMemo(() => {
    if (destPresetId === 'custom-from-planner') {
      return {
        label: customAddress,
        addressLine1: customAddress,
        position: customPos,
        inSurveyedCoverage: false,
      };
    }
    const found =
      SAMPLE_DESTINATIONS.find((d) => d.id === destPresetId) ?? SAMPLE_DESTINATIONS[0];
    return found;
  }, [destPresetId, customAddress, customPos]);

  const providerConfig = useMemo(
    () => ({
      uberClientId: import.meta.env.VITE_UBER_CLIENT_ID as string | undefined,
      olaUtmSource: import.meta.env.VITE_OLA_UTM_SOURCE as string | undefined,
    }),
    [],
  );

  const providerPreviews = useMemo(() => {
    if (!selectedPickup) return { previews: [], error: 'No verified pickup bay available.' };
    const providerIds: ProviderId[] = ['uber', 'ola', 'rapido'];
    try {
      const previews = providerIds.map((id) =>
        buildProviderHandoff(
          id,
          {
            label: selectedPickup.label,
            addressLine1: selectedPickup.addressLine1,
            position: selectedPickup.position,
          },
          {
            label: activeDestination.label,
            addressLine1: activeDestination.addressLine1,
            position: activeDestination.position,
          },
          providerConfig,
        ),
      );
      return { previews, error: null };
    } catch (err: unknown) {
      return {
        previews: [],
        error: err instanceof Error ? err.message : 'Unable to construct provider preview.',
      };
    }
  }, [selectedPickup, activeDestination, providerConfig]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setCopiedKey(`fallback-${key}`);
    }
  };

  const handleRecordHandoff = async (providerId: ProviderId) => {
    if (!selectedPickup) return;
    try {
      const res = await api.recordHandoff(providerId, selectedPickup.id, authToken);
      setHandoffLog(
        `Recorded ${providerId.toUpperCase()} handoff attempt at ${res.recordedAtUtc.slice(11, 19)} UTC. Your trip details remain preserved here until the provider confirms booking.`,
      );
    } catch {
      setHandoffLog(
        `Opened ${providerId.toUpperCase()} handoff. Your trip details remain preserved here.`,
      );
    }
  };

  const permittedForVehicle = selectedPickup
    ? selectedPickup.permittedVehicles.includes(vehicleFilter)
    : false;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Plan a Ride Handoff
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Review walking access to a surveyed Chennai pickup bay, verify both pins, and hand off explicitly to a ride provider.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenHelp}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] whitespace-nowrap"
        >
          Verified Help Contacts
        </button>
      </div>

      {/* Step 1: Pickup Bay & Destination Endpoint Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section
          aria-label="Pickup bay selection"
          className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
              01. Surveyed Pickup Bay
            </h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.08]">
              {(['auto', 'cab', 'bike'] as VehicleType[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVehicleFilter(v)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                    vehicleFilter === v
                      ? 'bg-white dark:bg-[#1C1E24] text-zinc-950 dark:text-zinc-50 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="pickup-bay-select"
              className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
            >
              Choose pickup point
            </label>
            <select
              id="pickup-bay-select"
              value={selectedPickup?.id ?? ''}
              onChange={(e) => setSelectedPickupId(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
            >
              {pickups.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} — {p.zoneName}
                </option>
              ))}
            </select>
          </div>

          {selectedPickup && (
            <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-white/[0.07]">
              <div className="space-y-1">
                <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
                  {selectedPickup.addressLine1}
                </p>
                <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {selectedPickup.position.lat.toFixed(5)}, {selectedPickup.position.lng.toFixed(5)} · Hours{' '}
                  {selectedPickup.openLocal}–{selectedPickup.closeLocal} IST · Verified{' '}
                  {selectedPickup.verifiedDateUtc.slice(0, 10)}
                </p>
              </div>

              <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                <strong className="font-semibold text-zinc-950 dark:text-zinc-100">
                  Walk to pickup:
                </strong>{' '}
                {selectedPickup.walkInstructions}
              </p>

              {!permittedForVehicle && (
                <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Selected vehicle ({vehicleFilter}) is not listed as permitted at this bay.
                </p>
              )}

              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    `${selectedPickup.addressLine1} (${selectedPickup.position.lat.toFixed(5)}, ${selectedPickup.position.lng.toFixed(5)})`,
                    'pickup',
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors"
              >
                {copiedKey === 'pickup' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                    Pickup address copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Copy pickup address
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* Step 2: Destination Endpoint */}
        <section
          aria-label="Ride destination details"
          className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
            02. Vehicle Drop-off &amp; Final Walk
          </h2>

          <div>
            <label
              htmlFor="ride-dest-select"
              className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
            >
              Destination endpoint
            </label>
            <select
              id="ride-dest-select"
              value={destPresetId}
              onChange={(e) => {
                const val = e.target.value;
                setDestPresetId(val);
                const match = SAMPLE_DESTINATIONS.find((d) => d.id === val);
                if (match) {
                  setCustomAddress(match.addressLine1);
                  setCustomPos(match.position);
                }
              }}
              className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
            >
              {initialDestinationPos && (
                <option value="custom-from-planner">
                  Selected Planner Destination ({initialDestinationLabel})
                </option>
              )}
              {SAMPLE_DESTINATIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-white/[0.07]">
            <div className="space-y-1">
              <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
                {activeDestination.addressLine1}
              </p>
              <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {activeDestination.position.lat.toFixed(5)}, {activeDestination.position.lng.toFixed(5)}
              </p>
            </div>

            {!activeDestination.inSurveyedCoverage && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>
                  Final walk at this destination lies outside surveyed pilot corridors. Verify road side and lighting inside your ride app before confirming drop-off.
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                void handleCopy(
                  `${activeDestination.addressLine1} (${activeDestination.position.lat.toFixed(5)}, ${activeDestination.position.lng.toFixed(5)})`,
                  'dropoff',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors"
            >
              {copiedKey === 'dropoff' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                  Destination address copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copy destination address
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Step 3: Provider Adapters (Uber / Ola / Rapido) */}
      <section
        aria-label="Ride providers"
        className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-zinc-200 dark:border-white/[0.07] pb-3.5">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
              03. Continue to Ride Provider
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
              Only validated endpoints are shared. No condition reports or student account tokens travel with ride links.
            </p>
          </div>
          <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
            Provider confirms fare &amp; vehicle
          </span>
        </div>

        {providerPreviews.error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{providerPreviews.error}</span>
          </div>
        )}

        {handoffLog && (
          <div
            role="status"
            className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
          >
            {handoffLog}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-zinc-200 dark:divide-white/[0.07]">
          {providerPreviews.previews.map((provider) => (
            <article
              key={provider.providerId}
              className="py-4 md:py-0 md:px-5 first:pt-0 md:first:pl-0 last:pb-0 md:last:pr-0 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
                    <Car className="w-4 h-4 text-amber-500" aria-hidden="true" />
                    {provider.providerName}
                  </h3>
                  <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    {provider.mode === 'deep_link' ? 'HTTPS handoff' : 'Manual copy'}
                  </span>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {provider.availabilityReason}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-500 leading-relaxed">
                  {provider.disclaimer}
                </p>
              </div>

              <div className="pt-2">
                {provider.handoffUrl ? (
                  <a
                    href={provider.handoffUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleRecordHandoff(provider.providerId)}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors"
                  >
                    Open {provider.providerName} preview
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void handleCopy(provider.pickupCopyText, `${provider.providerId}-p`);
                        void handleRecordHandoff(provider.providerId);
                      }}
                      className="min-h-[40px] px-2.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.12] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors"
                    >
                      {copiedKey === `${provider.providerId}-p` ? 'Copied pickup' : 'Copy pickup'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(provider.dropoffCopyText, `${provider.providerId}-d`)
                      }
                      className="min-h-[40px] px-2.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.12] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors"
                    >
                      {copiedKey === `${provider.providerId}-d` ? 'Copied drop' : 'Copy drop-off'}
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
