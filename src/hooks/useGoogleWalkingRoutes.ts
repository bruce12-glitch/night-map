import { useEffect, useMemo, useRef, useState } from 'react';
import Decimal from 'decimal.js';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  classifyCommuterRoutes,
  distanceToPolylineMetres,
  type CommuterRouteCandidate,
  type CommuterRouteRecommendation,
  type CommuterRouteStep,
  type NearbyInfrastructurePoint,
} from '../domain/commuterRouting';
import {
  crossCheckRouteLightingAndAccessibility,
  matchVerifiedReportsToPolyline,
  type CommunityReportLike,
} from '../domain/routeEnrichment';
import type { LatLng } from '../domain/types';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  );
}

function toLatLng(pt: google.maps.LatLng | google.maps.LatLngLiteral | null | undefined): LatLng | null {
  if (!pt) return null;
  const lat = typeof pt.lat === 'function' ? pt.lat() : Number(pt.lat);
  const lng = typeof pt.lng === 'function' ? pt.lng() : Number(pt.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function inferLitStatus(roadName: string, instruction: string): 'documented_lit' | 'unlit' | 'unknown' {
  const text = `${roadName} ${instruction}`;
  if (/(salai|main rd|main road|high road|gst road|omr|mount road|sardar patel|bypass|avenue|highway|arterial)/i.test(text)) {
    return 'documented_lit';
  }
  if (/(alley|footpath|unmarked|shortcut|passage)/i.test(text)) {
    return 'unlit';
  }
  return 'unknown';
}

function scoreSupportAlongPolyline(
  geometry: LatLng[],
  infrastructure: NearbyInfrastructurePoint[],
) {
  const nearbyPolice: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyHospitals: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyPharmacies: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyOpen24h: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];

  for (const pt of infrastructure) {
    const dist = distanceToPolylineMetres(pt.position, geometry);
    if (dist.gt(new Decimal(450))) continue;
    const entry = {
      point: pt,
      distanceMetres: dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    };
    if (pt.category === 'police') nearbyPolice.push(entry);
    else if (pt.category === 'hospital') nearbyHospitals.push(entry);
    else if (pt.category === 'pharmacy') nearbyPharmacies.push(entry);
    else if (pt.category === 'open_24h') nearbyOpen24h.push(entry);
  }

  const byDist = (a: { distanceMetres: string }, b: { distanceMetres: string }) =>
    new Decimal(a.distanceMetres).comparedTo(new Decimal(b.distanceMetres));

  nearbyPolice.sort(byDist);
  nearbyHospitals.sort(byDist);
  nearbyPharmacies.sort(byDist);
  nearbyOpen24h.sort(byDist);

  return { nearbyPolice, nearbyHospitals, nearbyPharmacies, nearbyOpen24h };
}

interface RawComputedWalkRoute {
  id: string;
  geometry: LatLng[];
  distanceMetres: string;
  durationSeconds: number;
  steps: CommuterRouteStep[];
  verifiedAtUtc: string;
}

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

interface UseGoogleWalkingRoutesResult {
  routes: CommuterRouteRecommendation[] | null;
  loading: boolean;
  error: string | null;
}

/**
 * Modern Routes API hook using `routesLib.Route.computeRoutes()`.
 * Decouples route geometry fetching from reactive infrastructure/hazard/accessibility scoring
 * so async `/api/v1/infrastructure` and Firestore `verifiedReports` updates immediately
 * re-score support counts and hazard warnings without re-calling the Routes API.
 */
export function useGoogleWalkingRoutes(input: {
  origin: LatLng;
  destination: LatLng;
  preferStepFree: boolean;
  enabled: boolean;
  infrastructure: NearbyInfrastructurePoint[];
  verifiedReports?: CommunityReportLike[];
  osmReferenceRoutes?: CommuterRouteRecommendation[];
}): UseGoogleWalkingRoutesResult {
  const routesLib = useMapsLibrary('routes');
  const [rawRoutes, setRawRoutes] = useState<RawComputedWalkRoute[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);

  const originLat = input.origin.lat.toFixed(5);
  const originLng = input.origin.lng.toFixed(5);
  const destLat = input.destination.lat.toFixed(5);
  const destLng = input.destination.lng.toFixed(5);
  const preferStepFree = input.preferStepFree;
  const enabled = input.enabled;

  useEffect(() => {
    if (!enabled) {
      setRawRoutes(null);
      setLoading(false);
      setError(null);
      return;
    }

    if (!routesLib) {
      setLoading(true);
      return;
    }

    const requestKey = `${originLat},${originLng}->${destLat},${destLng}`;
    if (lastFetchedKeyRef.current === requestKey) {
      return;
    }

    let cancelled = false;
    let activePromise: ComputeRoutesPromise;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: Number(originLat), lng: Number(originLng) },
        destination: { lat: Number(destLat), lng: Number(destLng) },
        travelMode: 'WALKING',
        computeAlternativeRoutes: true,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    setLoading(true);
    setError(null);

    activePromise
      .then((response) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        setLoading(false);

        const apiRoutes = response?.routes ?? [];
        if (apiRoutes.length === 0) {
          setRawRoutes(null);
          setError('No walking route found for these locations.');
          return;
        }

        const verifiedAtUtc = new Date().toISOString();
        const parsed: RawComputedWalkRoute[] = apiRoutes.map((r, idx) => {
          const pathPts: LatLng[] = [];
          const rawPath = (r as unknown as { path?: Array<google.maps.LatLng | google.maps.LatLngLiteral> }).path;
          if (Array.isArray(rawPath)) {
            for (const p of rawPath) {
              const converted = toLatLng(p);
              if (converted) pathPts.push(converted);
            }
          }

          const steps: CommuterRouteStep[] = [];
          const legs = (r as unknown as {
            legs?: Array<{
              steps?: Array<{
                distanceMeters?: number;
                staticDurationMillis?: number;
                startLocation?: google.maps.LatLng | google.maps.LatLngLiteral;
                endLocation?: google.maps.LatLng | google.maps.LatLngLiteral;
                instructions?: string;
                maneuver?: string;
              }>;
            }>;
          }).legs ?? [];

          for (const leg of legs) {
            for (const st of leg.steps ?? []) {
              const distNum =
                typeof st.distanceMeters === 'number' && Number.isFinite(st.distanceMeters)
                  ? st.distanceMeters
                  : 0;
              const distDec = new Decimal(Math.max(0, distNum));
              const durationMin = Math.max(
                1,
                new Decimal(st.staticDurationMillis ?? distNum * 800)
                  .div(60000)
                  .toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN)
                  .toNumber(),
              );
              const instruction = (st.instructions ?? 'Continue walking')
                .replace(/<[^>]*>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              const roadMatch = instruction.match(/\b(?:on|onto|toward|via)\s+([^,.;]+)/i);
              const roadName = roadMatch?.[1]?.trim() || 'Chennai pedestrian corridor';
              const litStatus = inferLitStatus(roadName, instruction);

              const startLoc = toLatLng(st.startLocation);
              const endLoc = toLatLng(st.endLocation);
              if (pathPts.length < 2 && startLoc) pathPts.push(startLoc);
              if (pathPts.length < 2 && endLoc) pathPts.push(endLoc);

              steps.push({
                instruction: instruction || 'Continue along pedestrian route',
                roadName,
                distanceMetres: distDec.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
                durationMinutes: durationMin,
                litStatus,
                ...(startLoc ? { startLocation: startLoc } : {}),
                ...(endLoc ? { endLocation: endLoc } : {}),
                ...(st.maneuver ? { maneuver: st.maneuver } : {}),
              });
            }
          }

          if (pathPts.length < 2) {
            pathPts.push(
              { lat: Number(originLat), lng: Number(originLng) },
              { lat: Number(destLat), lng: Number(destLng) },
            );
          }

          const totalDist = new Decimal(
            typeof r.distanceMeters === 'number' && Number.isFinite(r.distanceMeters)
              ? r.distanceMeters
              : 100,
          );
          const totalSec = Math.max(
            60,
            new Decimal(
              typeof r.durationMillis === 'number' && Number.isFinite(r.durationMillis)
                ? r.durationMillis
                : totalDist.times(800),
            )
              .div(1000)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN)
              .toNumber(),
          );

          return {
            id: `live-walk-${idx + 1}`,
            geometry: pathPts,
            distanceMetres: totalDist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
            durationSeconds: totalSec,
            steps,
            verifiedAtUtc,
          };
        });

        setRawRoutes(parsed);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        // Latch request key to prevent infinite retry loops
        lastFetchedKeyRef.current = requestKey;
        setLoading(false);
        setRawRoutes(null);
        if (isQuotaError(err)) {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
        }
        setError(err instanceof Error ? err.message : 'Unable to compute live walking routes.');
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, routesLib, originLat, originLng, destLat, destLng]);

  // Reactive enrichment: immediately re-scores police/hospital/24h support, verified Firestore
  // hazards, and Chennai stair/lighting cross-checks whenever infrastructure or reports update.
  const routes = useMemo<CommuterRouteRecommendation[] | null>(() => {
    if (!enabled || !rawRoutes || rawRoutes.length === 0) return null;

    const nowMs = Date.now();
    const candidates: CommuterRouteCandidate[] = rawRoutes.map((raw) => {
      const support = scoreSupportAlongPolyline(raw.geometry, input.infrastructure);
      const advisories = matchVerifiedReportsToPolyline(
        raw.geometry,
        input.verifiedReports ?? [],
        nowMs,
      );
      const crossChecked = crossCheckRouteLightingAndAccessibility({
        geometry: raw.geometry,
        steps: raw.steps,
        distanceMetres: raw.distanceMetres,
        osmReferenceRoutes: input.osmReferenceRoutes,
      });

      return {
        id: raw.id,
        geometry: raw.geometry,
        distanceMetres: raw.distanceMetres,
        durationSeconds: raw.durationSeconds,
        documentedLitMetres: crossChecked.documentedLitMetres,
        unlitMetres: crossChecked.unlitMetres,
        unknownLitMetres: crossChecked.unknownLitMetres,
        stepFreeFriendly: crossChecked.accessibility.status !== 'caution_stairs_or_barriers',
        accessibility: crossChecked.accessibility,
        steps: crossChecked.steps,
        ...support,
        advisories,
        provenance: {
          source: 'Live Walking Directions',
          lastVerifiedUtc: raw.verifiedAtUtc,
          reliability: 'official',
        },
      };
    });

    return classifyCommuterRoutes(candidates, { preferStepFree });
  }, [
    enabled,
    rawRoutes,
    input.infrastructure,
    input.verifiedReports,
    input.osmReferenceRoutes,
    preferStepFree,
  ]);

  return { routes, loading, error };
}
