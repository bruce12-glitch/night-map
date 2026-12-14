import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, MapPin, Navigation } from 'lucide-react';
import { CHENNAI_DEFAULT_CENTER } from '../domain/fixtures';
import { formatCategory } from '../domain/routing';
import type { TransitPlace } from '../lib/api';
import type {
  CorridorNotice,
  GraphNode,
  GraphSnapshot,
  LatLng,
  PickupPoint,
  RouteOption,
} from '../domain/types';

export interface LiveGoogleRouteSummary {
  distanceMeters: number;
  durationMinutes: number;
  steps: string[];
}

interface CampusMapProps {
  graph: GraphSnapshot | null;
  activeNotices: CorridorNotice[];
  routeOptions: RouteOption[];
  selectedOptionId: string | null;
  onSelectOption?: (optionId: string) => void;
  originNode: GraphNode | null;
  destinationNode: GraphNode | null;
  selectedPickup?: PickupPoint | null;
  liveGoogleOrigin?: { label: string; position: LatLng } | null;
  liveGoogleDestination?: { label: string; position: LatLng } | null;
  selectedTransitPlace?: TransitPlace | null;
  onLiveRouteComputed?: (summary: LiveGoogleRouteSummary | null, error: string | null) => void;
  theme: 'dark' | 'light';
  textOnlyMode: boolean;
  onToggleTextOnly: () => void;
  hasApiKey: boolean;
  onSelectSegmentForReport?: (segmentId: string) => void;
  showEmergencyAnchors?: boolean;
  showResidentialGuards?: boolean;
  showIncidentPins?: boolean;
}

interface NodeMarkerProps {
  position: LatLng;
  title: string;
  background: string;
  borderColor: string;
  glyphColor: string;
  glyphText?: string;
  zIndex?: number;
  onMarkerClick: (marker: google.maps.marker.AdvancedMarkerElement) => void;
}

function NodeAdvancedMarker({
  position,
  title,
  background,
  borderColor,
  glyphColor,
  glyphText,
  zIndex,
  onMarkerClick,
}: NodeMarkerProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <AdvancedMarker
      ref={markerRef}
      position={position}
      title={title}
      zIndex={zIndex}
      onClick={() => {
        if (marker) onMarkerClick(marker);
      }}
    >
      <Pin
        background={background}
        borderColor={borderColor}
        glyphColor={glyphColor}
        glyphText={glyphText}
      />
    </AdvancedMarker>
  );
}

/**
 * Renders surveyed pilot corridors + route option polylines + optional live Google Routes API walking path
 * using imperative google.maps.Polyline instances stored strictly in useRef.
 */
function CorridorAndRouteOverlays({
  graph,
  activeNotices,
  routeOptions,
  selectedOptionId,
  originNode,
  destinationNode,
  selectedPickup,
  liveGoogleOrigin,
  liveGoogleDestination,
  selectedTransitPlace,
  onLiveRouteComputed,
}: {
  graph: GraphSnapshot | null;
  activeNotices: CorridorNotice[];
  routeOptions: RouteOption[];
  selectedOptionId: string | null;
  originNode: GraphNode | null;
  destinationNode: GraphNode | null;
  selectedPickup?: PickupPoint | null;
  liveGoogleOrigin?: { label: string; position: LatLng } | null;
  liveGoogleDestination?: { label: string; position: LatLng } | null;
  selectedTransitPlace?: TransitPlace | null;
  onLiveRouteComputed?: (summary: LiveGoogleRouteSummary | null, error: string | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const corridorPolylinesRef = useRef<google.maps.Polyline[]>([]);
  const routePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const livePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastLiveKeyRef = useRef<string | null>(null);
  const onLiveRouteRef = useRef(onLiveRouteComputed);

  useEffect(() => {
    onLiveRouteRef.current = onLiveRouteComputed;
  });

  // Deduplicate bidirectional edges to one visual polyline per segmentId
  const uniqueEdges = useMemo(() => {
    if (!graph) return [];
    const seen: Record<string, boolean> = {};
    return graph.edges.filter((edge) => {
      if (seen[edge.segmentId]) return false;
      seen[edge.segmentId] = true;
      return true;
    });
  }, [graph]);

  const noticeSegments = useMemo(() => {
    const mapRec: Record<string, boolean> = {};
    for (const n of activeNotices) {
      if (n.status === 'active') mapRec[n.segmentId] = true;
    }
    return mapRec;
  }, [activeNotices]);

  // 1. Draw base surveyed corridor edges
  useEffect(() => {
    corridorPolylinesRef.current.forEach((p) => p.setMap(null));
    corridorPolylinesRef.current = [];

    if (!map || !window.google?.maps?.Polyline || uniqueEdges.length === 0) return;

    const created: google.maps.Polyline[] = [];
    for (const edge of uniqueEdges) {
      const hasNotice = Boolean(noticeSegments[edge.segmentId]);
      const isLimited = edge.coverageStatus === 'limited_info';
      const strokeColor = hasNotice ? '#F59E0B' : isLimited ? '#94A3B8' : '#334155';

      const poly = new window.google.maps.Polyline({
        path: edge.path,
        strokeColor,
        strokeOpacity: hasNotice ? 0.85 : 0.5,
        strokeWeight: hasNotice ? 4 : 2.5,
        zIndex: hasNotice ? 20 : 10,
      });
      poly.setMap(map);
      created.push(poly);
    }

    corridorPolylinesRef.current = created;
    return () => {
      created.forEach((p) => p.setMap(null));
      corridorPolylinesRef.current = [];
    };
  }, [map, uniqueEdges, noticeSegments]);

  // 2. Draw pilot route comparison options (selected highlighted on top)
  useEffect(() => {
    routePolylinesRef.current.forEach((p) => p.setMap(null));
    routePolylinesRef.current = [];

    if (!map || !window.google?.maps?.Polyline || routeOptions.length === 0) return;

    const created: google.maps.Polyline[] = [];
    const bounds = new window.google.maps.LatLngBounds();
    let hasBounds = false;

    for (const opt of routeOptions) {
      const isSelected = opt.optionId === selectedOptionId;
      const hasAffected = Number(opt.affectedMetres) > 0;
      const strokeColor = isSelected
        ? hasAffected
          ? '#F59E0B'
          : '#10B981'
        : '#71717A';

      const poly = new window.google.maps.Polyline({
        path: opt.geometry,
        strokeColor,
        strokeOpacity: isSelected ? 0.96 : 0.45,
        strokeWeight: isSelected ? 6 : 4,
        zIndex: isSelected ? 100 : 50,
      });
      poly.setMap(map);
      created.push(poly);

      for (const pt of opt.geometry) {
        bounds.extend(pt);
        hasBounds = true;
      }
    }

    if (selectedPickup) {
      bounds.extend(selectedPickup.position);
      hasBounds = true;
    }

    if (hasBounds && !liveGoogleOrigin && !liveGoogleDestination) {
      map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
    }

    routePolylinesRef.current = created;
    return () => {
      created.forEach((p) => p.setMap(null));
      routePolylinesRef.current = [];
    };
  }, [map, routeOptions, selectedOptionId, selectedPickup, liveGoogleOrigin, liveGoogleDestination]);

  // Fit bounds when origin/destination changes without route options (e.g. disconnected X)
  useEffect(() => {
    if (!map || !window.google?.maps?.LatLngBounds) return;
    if (routeOptions.length > 0 || liveGoogleOrigin || liveGoogleDestination) return;
    if (!originNode && !destinationNode) return;

    const bounds = new window.google.maps.LatLngBounds();
    if (originNode) bounds.extend(originNode.position);
    if (destinationNode) bounds.extend(destinationNode.position);
    if (selectedPickup) bounds.extend(selectedPickup.position);
    map.fitBounds(bounds, { top: 64, right: 64, bottom: 64, left: 64 });
  }, [map, originNode, destinationNode, selectedPickup, routeOptions.length, liveGoogleOrigin, liveGoogleDestination]);

  // 3. Modern Routes API (`Route.computeRoutes`) for live Google Places Chennai walking searches
  const liveOriginKey = liveGoogleOrigin
    ? `${liveGoogleOrigin.position.lat.toFixed(6)},${liveGoogleOrigin.position.lng.toFixed(6)}`
    : '';
  const liveDestKey = liveGoogleDestination
    ? `${liveGoogleDestination.position.lat.toFixed(6)},${liveGoogleDestination.position.lng.toFixed(6)}`
    : '';

  const liveOriginRef = useRef(liveGoogleOrigin);
  const liveDestRef = useRef(liveGoogleDestination);
  useEffect(() => {
    liveOriginRef.current = liveGoogleOrigin;
    liveDestRef.current = liveGoogleDestination;
  });

  useEffect(() => {
    if (!liveOriginKey || !liveDestKey) {
      livePolylinesRef.current.forEach((p) => p.setMap(null));
      livePolylinesRef.current = [];
      lastLiveKeyRef.current = null;
      onLiveRouteRef.current?.(null, null);
      return;
    }

    if (!map || !routesLib) return;

    const requestKey = `${liveOriginKey}->${liveDestKey}:WALKING`;
    if (lastLiveKeyRef.current === requestKey) return;

    let cancelled = false;
    lastLiveKeyRef.current = requestKey;

    livePolylinesRef.current.forEach((p) => p.setMap(null));
    livePolylinesRef.current = [];

    const req: google.maps.routes.ComputeRoutesRequest = {
      origin: liveOriginRef.current!.position,
      destination: liveDestRef.current!.position,
      travelMode: 'WALKING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
    };

    routesLib.Route.computeRoutes(req)
      .then(({ routes }) => {
        if (cancelled) return;
        const primary = routes?.[0];
        if (!primary) {
          onLiveRouteRef.current?.(null, 'No walking route returned by Google Routes API.');
          return;
        }
        const polylines = primary.createPolylines();
        polylines.forEach((poly: google.maps.Polyline) => {
          poly.setOptions({
            strokeColor: '#38BDF8',
            strokeWeight: 6,
            strokeOpacity: 0.95,
            zIndex: 120,
          });
          poly.setMap(map);
        });
        livePolylinesRef.current = polylines;

        if (primary.viewport) {
          map.fitBounds(primary.viewport, { top: 48, right: 48, bottom: 48, left: 48 });
        }

        const stepList: string[] = [];
        for (const leg of primary.legs ?? []) {
          for (const step of leg.steps ?? []) {
            if (step.instructions) {
              stepList.push(step.instructions);
            }
          }
        }

        onLiveRouteRef.current?.(
          {
            distanceMeters: primary.distanceMeters ?? 0,
            durationMinutes: Math.max(1, Math.ceil((primary.durationMillis ?? 0) / 60000)),
            steps: stepList,
          },
          null,
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = String(err instanceof Error ? err.message : err);
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onLiveRouteRef.current?.(
          null,
          'Unable to fetch live Google walking route right now. Surveyed Chennai pilot corridors remain available.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, liveOriginKey, liveDestKey]);

  useEffect(() => {
    return () => {
      livePolylinesRef.current.forEach((p) => p.setMap(null));
      livePolylinesRef.current = [];
    };
  }, []);

  return null;
}

export function CampusMap({
  graph,
  activeNotices,
  routeOptions,
  selectedOptionId,
  originNode,
  destinationNode,
  selectedPickup,
  liveGoogleOrigin,
  liveGoogleDestination,
  selectedTransitPlace,
  onLiveRouteComputed,
  theme,
  textOnlyMode,
  onToggleTextOnly,
  hasApiKey,
  onSelectSegmentForReport,
  showEmergencyAnchors = true,
  showResidentialGuards = true,
  showIncidentPins = true,
}: CampusMapProps) {
  const [activeInfo, setActiveInfo] = useState<{
    anchor: google.maps.marker.AdvancedMarkerElement;
    title: string;
    subtitle: string;
    detail: string;
    segmentId?: string;
    phoneDial?: string;
  } | null>(null);

  const handleCloseInfo = useCallback(() => setActiveInfo(null), []);

  const selectedOption = useMemo(
    () => routeOptions.find((o) => o.optionId === selectedOptionId) ?? routeOptions[0] ?? null,
    [routeOptions, selectedOptionId],
  );

  // Notice markers placed at midpoint of affected segments
  const noticePins = useMemo(() => {
    if (!graph) return [];
    const seen: Record<string, boolean> = {};
    const pins: Array<{
      notice: CorridorNotice;
      position: LatLng;
      segmentLabel: string;
    }> = [];
    for (const notice of activeNotices) {
      if (notice.status !== 'active' || seen[notice.segmentId]) continue;
      const edge = graph.edges.find((e) => e.segmentId === notice.segmentId);
      if (!edge || edge.path.length === 0) continue;
      seen[notice.segmentId] = true;
      const mid = edge.path[Math.floor(edge.path.length / 2)];
      pins.push({
        notice,
        position: mid,
        segmentLabel: edge.label,
      });
    }
    return pins;
  }, [graph, activeNotices]);

  if (textOnlyMode || !hasApiKey) {
    return (
      <section
        aria-label="Written itinerary and transit details"
        className="flex flex-col h-full min-h-[380px] bg-white dark:bg-[#131820] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-6 overflow-y-auto space-y-5"
      >
        {!textOnlyMode && <img className="coast" src="/chennai-evening.svg" alt="" width="900" height="244" />}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-white/[0.08]">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-slate-50">
              {selectedTransitPlace ? 'Stop details' : 'Walking directions'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              {!hasApiKey
                ? selectedOption ? 'Sample route • Check local conditions before setting out.' : 'Chennai'
                : 'Low-data text mode active.'}
            </p>
          </div>
          {hasApiKey && (
            <button
              type="button"
              onClick={onToggleTextOnly}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B222D] transition-colors whitespace-nowrap shrink-0"
            >
              Show map
            </button>
          )}
        </div>

        {selectedTransitPlace && (
          <div className="rounded-xl border border-amber-300/60 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/[0.06] p-4 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-950 dark:text-slate-50">
                  {selectedTransitPlace.name}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {selectedTransitPlace.feed.toUpperCase()} · {selectedTransitPlace.kind.replace('_', ' ')}
                  {selectedTransitPlace.code ? ` · Code ${selectedTransitPlace.code}` : ''}
                  {selectedTransitPlace.pilotArea ? ` · ${selectedTransitPlace.pilotArea} pilot` : ''}
                </p>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
                {selectedTransitPlace.lat.toFixed(5)}, {selectedTransitPlace.lng.toFixed(5)}
              </span>
            </div>
            {selectedTransitPlace.description && (
              <p className="text-xs text-slate-700 dark:text-slate-300">
                {selectedTransitPlace.description}
              </p>
            )}
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Static directory record (Reclaim Chennai / ChennaiGTFS, ODbL 1.0). Confirm footpath lighting, crossings, and pickup permissions on site.
            </p>
          </div>
        )}

        {selectedOption ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-950 dark:text-slate-50">
                {selectedOption.title}
              </h3>
              <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                {selectedOption.durationMinutes} min · {Number(selectedOption.distanceMetres).toFixed(0)} m
                {Number(selectedOption.affectedMetres) > 0
                  ? ` · ${Number(selectedOption.affectedMetres).toFixed(0)} m notice`
                  : ''}
                {Number(selectedOption.unknownMetres) > 0
                  ? ` · ${Number(selectedOption.unknownMetres).toFixed(0)} m unchecked`
                  : ''}
              </span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300">{selectedOption.explanation}</p>
            <ol className="divide-y divide-slate-200 dark:divide-white/[0.07] border-t border-b border-slate-200 dark:border-white/[0.07]">
              {selectedOption.steps.map((step, idx) => (
                <li key={step.edgeId} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-slate-950 dark:text-slate-50">
                      {idx + 1}. {step.segmentLabel}
                    </span>
                    <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {step.travelMinutes} min · {Number(step.metres).toFixed(0)} m
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {step.fromLabel} → {step.toLabel} · {step.accessibility.replace('_', ' ')} ·{' '}
                    {step.coverageStatus === 'limited_info' ? 'Unchecked section' : 'Checked'}
                  </p>
                  {step.activeNotices.map((n) => (
                    <p
                      key={n.noticeId}
                      className="text-xs font-medium text-amber-700 dark:text-amber-400 pt-0.5"
                    >
                      {formatCategory(n.category)}: {n.summary}
                    </p>
                  ))}
                </li>
              ))}
            </ol>
          </div>
        ) : selectedTransitPlace ? (
          <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
            <p>
              Stop ID: <span className="font-mono text-slate-800 dark:text-slate-200">{selectedTransitPlace.id}</span>
              {selectedTransitPlace.parentId ? (
                <>
                  {' '}· Parent station:{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">{selectedTransitPlace.parentId}</span>
                </>
              ) : null}
            </p>
            <p>
              Use <strong className="text-slate-800 dark:text-slate-200">{selectedTransitPlace.pilotArea ? `Open ${selectedTransitPlace.pilotArea} walks` : 'Night Walks'}</strong> to compare sample walks, or click{' '}
              <strong className="text-slate-800 dark:text-slate-200">Plan Ride</strong> to review pickup options.
            </p>
          </div>
        ) : (
          <div className="my-auto py-12 text-center space-y-2">
            <Navigation className="w-6 h-6 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Choose a walk or transit stop to see the details here.
            </p>
          </div>
        )}
      </section>
    );
  }

  return (
    <div
      data-testid="campus-map-container"
      className="relative w-full h-full min-h-[380px] lg:min-h-0 rounded-2xl overflow-hidden border border-zinc-200 dark:border-white/[0.08] bg-[#111216]"
    >
      <GoogleMap
        mapId="DEMO_MAP_ID"
        colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
        defaultCenter={CHENNAI_DEFAULT_CENTER}
        defaultZoom={15}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={true}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <CorridorAndRouteOverlays
          graph={graph}
          activeNotices={activeNotices}
          routeOptions={routeOptions}
          selectedOptionId={selectedOptionId}
          originNode={originNode}
          destinationNode={destinationNode}
          selectedPickup={selectedPickup}
          liveGoogleOrigin={liveGoogleOrigin}
          liveGoogleDestination={liveGoogleDestination}
          onLiveRouteComputed={onLiveRouteComputed}
        />

        {/* Origin & Destination Markers */}
        {originNode && !liveGoogleOrigin && (
          <NodeAdvancedMarker
            position={originNode.position}
            title={`Origin: ${originNode.label}`}
            background="#0284C7"
            borderColor="#E0F2FE"
            glyphColor="#FFFFFF"
            glyphText="S"
            zIndex={200}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: originNode.label,
                subtitle: `${originNode.zoneName} · ${originNode.tamilLabel}`,
                detail: 'Selected walking origin (Synthetic pilot fixture node).',
              })
            }
          />
        )}

        {destinationNode && !liveGoogleDestination && (
          <NodeAdvancedMarker
            position={destinationNode.position}
            title={`Destination: ${destinationNode.label}`}
            background="#10B981"
            borderColor="#D1FAE5"
            glyphColor="#064E3B"
            glyphText="D"
            zIndex={200}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: destinationNode.label,
                subtitle: `${destinationNode.zoneName} · ${destinationNode.tamilLabel}`,
                detail: 'Selected walking destination (Synthetic pilot fixture node).',
              })
            }
          />
        )}

        {/* Live Google Places Origin / Destination Markers */}
        {liveGoogleOrigin && (
          <NodeAdvancedMarker
            position={liveGoogleOrigin.position}
            title={`Chennai Origin: ${liveGoogleOrigin.label}`}
            background="#0284C7"
            borderColor="#E0F2FE"
            glyphColor="#FFFFFF"
            glyphText="A"
            zIndex={220}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: liveGoogleOrigin.label,
                subtitle: 'Live Google Places origin',
                detail: `${liveGoogleOrigin.position.lat.toFixed(5)}, ${liveGoogleOrigin.position.lng.toFixed(5)}`,
              })
            }
          />
        )}

        {liveGoogleDestination && (
          <NodeAdvancedMarker
            position={liveGoogleDestination.position}
            title={`Chennai Destination: ${liveGoogleDestination.label}`}
            background="#10B981"
            borderColor="#D1FAE5"
            glyphColor="#064E3B"
            glyphText="B"
            zIndex={220}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: liveGoogleDestination.label,
                subtitle: 'Live Google Places destination',
                detail: `${liveGoogleDestination.position.lat.toFixed(5)}, ${liveGoogleDestination.position.lng.toFixed(5)}`,
              })
            }
          />
        )}

        {/* Selected Chennai Transit Stop Pin */}
        {selectedTransitPlace && (
          <NodeAdvancedMarker
            position={{ lat: selectedTransitPlace.lat, lng: selectedTransitPlace.lng }}
            title={selectedTransitPlace.name}
            background="#0284C7"
            borderColor="#E0F2FE"
            glyphColor="#FFFFFF"
            glyphText="T"
            zIndex={230}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: selectedTransitPlace.name,
                subtitle: `${selectedTransitPlace.feed.toUpperCase()} · ${selectedTransitPlace.kind.replace('_', ' ')}${selectedTransitPlace.code ? ` · ${selectedTransitPlace.code}` : ''}`,
                detail:
                  selectedTransitPlace.description ||
                  'Static transit record from Reclaim Chennai / ChennaiGTFS (ODbL 1.0).',
              })
            }
          />
        )}

        {/* Pickup Bay Marker */}
        {selectedPickup && (
          <NodeAdvancedMarker
            position={selectedPickup.position}
            title={`Pickup Bay: ${selectedPickup.label}`}
            background="#18181B"
            borderColor="#F59E0B"
            glyphColor="#FBBF24"
            glyphText="P"
            zIndex={190}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: selectedPickup.label,
                subtitle: `Vehicles: ${selectedPickup.permittedVehicles.join(', ')}`,
                detail: selectedPickup.walkInstructions,
              })
            }
          />
        )}

        {/* Active Corridor Notice Pins */}
        {noticePins.map(({ notice, position, segmentLabel }) => (
          <NodeAdvancedMarker
            key={notice.noticeId}
            position={position}
            title={`Advisory on ${notice.segmentId}: ${formatCategory(notice.category)}`}
            background="#D97706"
            borderColor="#FEF3C7"
            glyphColor="#FFFFFF"
            glyphText="!"
            zIndex={180}
            onMarkerClick={(anchor) =>
              setActiveInfo({
                anchor,
                title: `${formatCategory(notice.category)} · ${notice.segmentId}`,
                subtitle: segmentLabel,
                detail: notice.summary,
                segmentId: notice.segmentId,
              })
            }
          />
        ))}

        {/* Police Stations & 24/7 Hospitals */}
        {showEmergencyAnchors &&
          (graph?.safetyAnchors ?? [])
            .filter((a) => a.category === 'police_station' || a.category === 'hospital_24x7')
            .map((anchorItem) => {
              const isPolice = anchorItem.category === 'police_station';
              return (
                <NodeAdvancedMarker
                  key={anchorItem.id}
                  position={anchorItem.position}
                  title={anchorItem.label}
                  background={isPolice ? '#1D4ED8' : '#BE123C'}
                  borderColor={isPolice ? '#DBEAFE' : '#FFE4E6'}
                  glyphColor="#FFFFFF"
                  glyphText={isPolice ? 'PS' : 'H+'}
                  zIndex={175}
                  onMarkerClick={(anchor) =>
                    setActiveInfo({
                      anchor,
                      title: anchorItem.label,
                      subtitle: `${anchorItem.openHours} · ${anchorItem.phoneDisplay}`,
                      detail: anchorItem.detail,
                      phoneDial: anchorItem.phoneDial,
                    })
                  }
                />
              );
            })}

        {/* Guarded Residential Societies & Apartment Entrances */}
        {showResidentialGuards &&
          (graph?.safetyAnchors ?? [])
            .filter((a) => a.category === 'residential_guard')
            .map((resItem) => (
              <NodeAdvancedMarker
                key={resItem.id}
                position={resItem.position}
                title={resItem.label}
                background="#047857"
                borderColor="#D1FAE5"
                glyphColor="#FFFFFF"
                glyphText="RG"
                zIndex={170}
                onMarkerClick={(anchor) =>
                  setActiveInfo({
                    anchor,
                    title: resItem.label,
                    subtitle: `${resItem.openHours} · ${resItem.zoneName}`,
                    detail: resItem.detail,
                  })
                }
              />
            ))}

        {/* Geo-Pinned Vicinity Incidents & Late-Night Gathering Avoidance Spots */}
        {showIncidentPins &&
          (graph?.incidentPins ?? []).map((pin) => (
            <NodeAdvancedMarker
              key={pin.pinId}
              position={pin.position}
              title={`Alert: ${pin.title}`}
              background={pin.category === 'late_night_gathering' ? '#E11D48' : '#9F1239'}
              borderColor="#FECDD3"
              glyphColor="#FFFFFF"
              glyphText="⚠"
              zIndex={185}
              onMarkerClick={(anchor) =>
                setActiveInfo({
                  anchor,
                  title: pin.title,
                  subtitle: `${pin.activeHoursNote} · ${pin.category.replace(/_/g, ' ')}`,
                  detail: pin.description,
                  segmentId: pin.segmentId ?? undefined,
                })
              }
            />
          ))}

        {activeInfo && (
          <InfoWindow anchor={activeInfo.anchor} onCloseClick={handleCloseInfo}>
            <div className="max-w-xs text-zinc-900 p-1 space-y-1">
              <p className="font-semibold text-sm leading-snug">{activeInfo.title}</p>
              <p className="text-xs text-zinc-600">{activeInfo.subtitle}</p>
              <p className="text-xs text-zinc-800 pt-1">{activeInfo.detail}</p>
              <div className="flex flex-wrap items-center gap-3 pt-1.5">
                {activeInfo.phoneDial && (
                  <a
                    href={`tel:${activeInfo.phoneDial}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 hover:text-rose-900 underline"
                  >
                    Call {activeInfo.phoneDial}
                  </a>
                )}
                {activeInfo.segmentId && onSelectSegmentForReport && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSegmentForReport(activeInfo.segmentId!);
                      handleCloseInfo();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-900 underline"
                  >
                    Report update on {activeInfo.segmentId}
                  </button>
                )}
              </div>
            </div>
          </InfoWindow>
        )}
      </GoogleMap>

      {/* Compact bottom-left map legend */}
      <div className="pointer-events-auto absolute bottom-8 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-white/94 dark:bg-[#09090B]/92 backdrop-blur-md border border-zinc-200 dark:border-white/[0.1] px-3 py-2 text-[11px] text-zinc-700 dark:text-zinc-300 shadow-sm">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="inline-block w-3 h-0.5 bg-emerald-500" aria-hidden="true" />
          Clear path
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="inline-block w-2 h-2 rounded-full bg-blue-600" aria-hidden="true" />
          PS Police
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="inline-block w-2 h-2 rounded-full bg-rose-600" aria-hidden="true" />
          H+ 24/7 ER
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-700" aria-hidden="true" />
          RG Guards
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <MapPin className="w-3 h-3 text-amber-500" aria-hidden="true" />
          P Pickup
        </span>
        <button
          type="button"
          onClick={onToggleTextOnly}
          className="ml-1 text-amber-700 dark:text-amber-400 hover:underline font-medium"
        >
          Text itinerary
        </button>
      </div>

      {/* Warning notice if no active routes due to closure/disconnection */}
      {routeOptions.length === 0 && !liveGoogleOrigin && originNode && destinationNode && (
        <div className="absolute top-3 left-3 right-3 z-10 flex items-center gap-2 rounded-xl bg-amber-50/95 dark:bg-[#111216]/95 border border-amber-300 dark:border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span>No open surveyed route connects these two landmarks at the selected time.</span>
        </div>
      )}
    </div>
  );
}
