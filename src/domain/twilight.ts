import * as SunCalc from 'suncalc';
import type { LatLng } from './types';

export type TwilightPhase = 'daylight' | 'civil_twilight' | 'nautical_or_night';

export interface TwilightState {
  phase: TwilightPhase;
  isAfterDark: boolean;
  theme: 'light' | 'dark';
  /** Weight in [0, 1] favoring documented lit streets in route ranking */
  lightingWeight: number;
  /** Weight multiplier favoring open 24h / pharmacy support points */
  open24hWeight: number;
  civilDuskUtc: string | null;
  civilDawnUtc: string | null;
}

const DEFAULT_CHENNAI: LatLng = { lat: 13.0827, lng: 80.2707 };

function fallbackIstState(now: Date): TwilightState {
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const afterDark = istMinutes >= 18 * 60 + 15 || istMinutes < 6 * 60;
  return {
    phase: afterDark ? 'nautical_or_night' : 'daylight',
    isAfterDark: afterDark,
    theme: afterDark ? 'dark' : 'light',
    lightingWeight: afterDark ? 0.85 : 0,
    open24hWeight: afterDark ? 1.3 : 1,
    civilDuskUtc: null,
    civilDawnUtc: null,
  };
}

/**
 * Computes solar twilight phase and dynamic routing weights for Chennai using SunCalc.
 * Shifts route ranking toward better-lit corridors and 24x7 support points after sunset/twilight.
 */
export function getChennaiTwilightState(
  now: Date = new Date(),
  pos: LatLng = DEFAULT_CHENNAI,
): TwilightState {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return fallbackIstState(new Date());
  }
  const lat = Number.isFinite(pos.lat) ? pos.lat : DEFAULT_CHENNAI.lat;
  const lng = Number.isFinite(pos.lng) ? pos.lng : DEFAULT_CHENNAI.lng;

  const times = SunCalc.getTimes(now, lat, lng);
  const dawnMs = times.dawn?.getTime();
  const sunriseMs = times.sunrise?.getTime();
  const sunsetMs = times.sunset?.getTime();
  const duskMs = times.dusk?.getTime();
  const tMs = now.getTime();

  if (
    typeof dawnMs !== 'number' || !Number.isFinite(dawnMs) ||
    typeof sunriseMs !== 'number' || !Number.isFinite(sunriseMs) ||
    typeof sunsetMs !== 'number' || !Number.isFinite(sunsetMs) ||
    typeof duskMs !== 'number' || !Number.isFinite(duskMs)
  ) {
    return fallbackIstState(now);
  }

  let phase: TwilightPhase;
  let lightingWeight: number;
  let open24hWeight: number;
  if (tMs >= sunriseMs && tMs < sunsetMs) {
    phase = 'daylight';
    lightingWeight = 0;
    open24hWeight = 1;
  } else if ((tMs >= dawnMs && tMs < sunriseMs) || (tMs >= sunsetMs && tMs < duskMs)) {
    phase = 'civil_twilight';
    lightingWeight = 0.45;
    open24hWeight = 1.15;
  } else {
    phase = 'nautical_or_night';
    lightingWeight = 0.85;
    open24hWeight = 1.3;
  }

  const isAfterDark = phase !== 'daylight';
  return {
    phase,
    isAfterDark,
    theme: isAfterDark ? 'dark' : 'light',
    lightingWeight,
    open24hWeight,
    civilDuskUtc: new Date(duskMs).toISOString(),
    civilDawnUtc: new Date(dawnMs).toISOString(),
  };
}
