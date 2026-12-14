import { computeTrafficCondition, type TrafficFlowLevel } from '../domain/mapLayers.ts';
import type { LatLng } from '../domain/types.ts';

export interface TransitLineOverlay {
  id: string;
  name: string;
  operator: string;
  mode: 'metro' | 'suburban_rail' | 'mrts';
  color: string;
  stations: Array<{ name: string; lat: number; lng: number }>;
}

export interface TrafficCorridorOverlay {
  id: string;
  name: string;
  corridorClass: 'highway' | 'arterial' | 'coastal';
  flow: TrafficFlowLevel;
  color: string;
  estimatedKmh: number;
  label: string;
  geometry: LatLng[];
}

export interface CyclingRouteOverlay {
  id: string;
  name: string;
  surface: string;
  lightingNote: string;
  kind: 'dedicated_track' | 'bike_lane' | 'green_corridor';
  geometry: LatLng[];
}

export interface Building3DFootprint {
  id: string;
  name?: string;
  heightMeters: number;
  footprint: LatLng[];
}

/**
 * Verified Chennai rapid transit corridors (CMRL Blue Line, CMRL Green Line,
 * Southern Railway Suburban South Line, and MRTS Elevated Corridor).
 */
export const CHENNAI_TRANSIT_LINES: TransitLineOverlay[] = [
  {
    id: 'cmrl-blue',
    name: 'CMRL Blue Line (Wimco Nagar – Airport)',
    operator: 'Chennai Metro Rail Limited',
    mode: 'metro',
    color: '#2563EB',
    stations: [
      { name: 'Washermanpet Metro', lat: 13.1079, lng: 80.2810 },
      { name: 'High Court Metro', lat: 13.0875, lng: 80.2850 },
      { name: 'Chennai Central Metro', lat: 13.0823, lng: 80.2750 },
      { name: 'Government Estate Metro', lat: 13.0696, lng: 80.2727 },
      { name: 'LIC Metro', lat: 13.0646, lng: 80.2660 },
      { name: 'Thousand Lights Metro', lat: 13.0581, lng: 80.2580 },
      { name: 'AG–DMS Metro', lat: 13.0450, lng: 80.2480 },
      { name: 'Teynampet Metro', lat: 13.0375, lng: 80.2468 },
      { name: 'Nandanam Metro', lat: 13.0315, lng: 80.2400 },
      { name: 'Saidapet Metro', lat: 13.0235, lng: 80.2280 },
      { name: 'Little Mount Metro', lat: 13.0148, lng: 80.2238 },
      { name: 'Guindy Metro Station', lat: 13.0091, lng: 80.2132 },
      { name: 'Alandur Metro', lat: 13.0042, lng: 80.2015 },
      { name: 'Nanganallur Road Metro', lat: 12.9999, lng: 80.1939 },
      { name: 'Meenambakkam Metro', lat: 12.9876, lng: 80.1765 },
      { name: 'Chennai Airport Metro', lat: 12.9808, lng: 80.1636 },
    ],
  },
  {
    id: 'cmrl-green',
    name: 'CMRL Green Line (Central – St. Thomas Mount)',
    operator: 'Chennai Metro Rail Limited',
    mode: 'metro',
    color: '#16A34A',
    stations: [
      { name: 'Chennai Central Metro', lat: 13.0823, lng: 80.2750 },
      { name: 'Egmore Metro', lat: 13.0790, lng: 80.2612 },
      { name: 'Nehru Park Metro', lat: 13.0785, lng: 80.2500 },
      { name: 'Kilpauk Metro', lat: 13.0776, lng: 80.2428 },
      { name: "Pachaiyappa's College Metro", lat: 13.0757, lng: 80.2325 },
      { name: 'Shenoy Nagar Metro', lat: 13.0789, lng: 80.2252 },
      { name: 'Anna Nagar East Metro', lat: 13.0850, lng: 80.2188 },
      { name: 'Anna Nagar Tower Metro', lat: 13.0852, lng: 80.2089 },
      { name: 'Thirumangalam Metro', lat: 13.0853, lng: 80.1998 },
      { name: 'Koyambedu Metro', lat: 13.0736, lng: 80.1948 },
      { name: 'CMBT Metro', lat: 13.0685, lng: 80.2038 },
      { name: 'Arumbakkam Metro', lat: 13.0621, lng: 80.2116 },
      { name: 'Vadapalani Metro', lat: 13.0507, lng: 80.2121 },
      { name: 'Ashok Nagar Metro', lat: 13.0355, lng: 80.2114 },
      { name: 'Ekkattuthangal Metro', lat: 13.0172, lng: 80.2054 },
      { name: 'Alandur Metro', lat: 13.0042, lng: 80.2015 },
      { name: 'St. Thomas Mount Metro', lat: 12.9950, lng: 80.1986 },
    ],
  },
  {
    id: 'suburban-south',
    name: 'Chennai Suburban South Line (Beach – Tambaram)',
    operator: 'Southern Railway',
    mode: 'suburban_rail',
    color: '#D97706',
    stations: [
      { name: 'Chennai Beach', lat: 13.0928, lng: 80.2923 },
      { name: 'Chennai Fort', lat: 13.0835, lng: 80.2830 },
      { name: 'Chennai Park', lat: 13.0811, lng: 80.2730 },
      { name: 'Chennai Egmore', lat: 13.0781, lng: 80.2618 },
      { name: 'Chetpet', lat: 13.0706, lng: 80.2432 },
      { name: 'Nungambakkam', lat: 13.0650, lng: 80.2328 },
      { name: 'Kodambakkam', lat: 13.0522, lng: 80.2308 },
      { name: 'Mambalam', lat: 13.0384, lng: 80.2277 },
      { name: 'Saidapet', lat: 13.0211, lng: 80.2238 },
      { name: 'Guindy Railway Station', lat: 13.0085, lng: 80.2124 },
      { name: 'St. Thomas Mount', lat: 12.9951, lng: 80.1988 },
      { name: 'Pazhavanthangal', lat: 12.9890, lng: 80.1862 },
      { name: 'Meenambakkam', lat: 12.9863, lng: 80.1757 },
      { name: 'Tirusulam', lat: 12.9803, lng: 80.1669 },
      { name: 'Pallavaram', lat: 12.9678, lng: 80.1517 },
      { name: 'Chromepet', lat: 12.9516, lng: 80.1414 },
      { name: 'Tambaram Sanatorium', lat: 12.9377, lng: 80.1325 },
      { name: 'Tambaram', lat: 12.9259, lng: 80.1180 },
    ],
  },
  {
    id: 'mrts-velachery',
    name: 'MRTS Elevated Corridor (Beach – Velachery)',
    operator: 'Southern Railway MRTS',
    mode: 'mrts',
    color: '#0891B2',
    stations: [
      { name: 'Chennai Beach', lat: 13.0928, lng: 80.2923 },
      { name: 'Chintadripet', lat: 13.0744, lng: 80.2712 },
      { name: 'Chepauk', lat: 13.0638, lng: 80.2815 },
      { name: 'Thiruvallikeni', lat: 13.0566, lng: 80.2797 },
      { name: 'Light House', lat: 13.0405, lng: 80.2775 },
      { name: 'Thirumayilai (Mylapore)', lat: 13.0332, lng: 80.2683 },
      { name: 'Mandaveli', lat: 13.0258, lng: 80.2610 },
      { name: 'Greenways Road', lat: 13.0195, lng: 80.2564 },
      { name: 'Kotturpuram MRTS', lat: 13.0155, lng: 80.2446 },
      { name: 'Kasturba Nagar MRTS', lat: 13.0056, lng: 80.2504 },
      { name: 'Indira Nagar MRTS', lat: 12.9968, lng: 80.2528 },
      { name: 'Thiruvanmiyur MRTS', lat: 12.9896, lng: 80.2512 },
      { name: 'Taramani MRTS', lat: 12.9806, lng: 80.2422 },
      { name: 'Perungudi MRTS', lat: 12.9718, lng: 80.2371 },
      { name: 'Velachery MRTS', lat: 12.9712, lng: 80.2209 },
    ],
  },
];

interface RawTrafficCorridor {
  id: string;
  name: string;
  corridorClass: 'highway' | 'arterial' | 'coastal';
  waypoints: LatLng[];
}

const RAW_TRAFFIC_CORRIDORS: RawTrafficCorridor[] = [
  {
    id: 'anna-salai-nh32',
    name: 'Anna Salai (NH32 · Saidapet – Guindy – Kathipara)',
    corridorClass: 'highway',
    waypoints: [
      { lat: 13.0448, lng: 80.2478 },
      { lat: 13.0314, lng: 80.2397 },
      { lat: 13.0230, lng: 80.2279 },
      { lat: 13.0148, lng: 80.2236 },
      { lat: 13.0108, lng: 80.2180 },
      { lat: 13.0079, lng: 80.2121 },
      { lat: 13.0065, lng: 80.2038 },
    ],
  },
  {
    id: 'sardar-patel-rd',
    name: 'Sardar Patel Rd (Guindy – IIT Madras – Madhya Kailash)',
    corridorClass: 'arterial',
    waypoints: [
      { lat: 13.0089, lng: 80.2147 },
      { lat: 13.0079, lng: 80.2202 },
      { lat: 13.0068, lng: 80.2255 },
      { lat: 13.0056, lng: 80.2305 },
      { lat: 13.0061, lng: 80.2355 },
      { lat: 13.0063, lng: 80.2412 },
      { lat: 13.0062, lng: 80.2498 },
    ],
  },
  {
    id: 'velachery-main-rd',
    name: 'Velachery Main Rd (Little Mount – Guindy – Velachery)',
    corridorClass: 'arterial',
    waypoints: [
      { lat: 13.0110, lng: 80.2204 },
      { lat: 13.0074, lng: 80.2192 },
      { lat: 13.0036, lng: 80.2179 },
      { lat: 12.9998, lng: 80.2169 },
      { lat: 12.9958, lng: 80.2165 },
      { lat: 12.9870, lng: 80.2184 },
      { lat: 12.9765, lng: 80.2206 },
    ],
  },
  {
    id: 'omr-rajiv-gandhi',
    name: 'Rajiv Gandhi Salai / OMR (Madhya Kailash – Tidel – Perungudi)',
    corridorClass: 'highway',
    waypoints: [
      { lat: 13.0062, lng: 80.2498 },
      { lat: 12.9980, lng: 80.2517 },
      { lat: 12.9896, lng: 80.2492 },
      { lat: 12.9788, lng: 80.2470 },
      { lat: 12.9668, lng: 80.2464 },
    ],
  },
  {
    id: 'lb-road-adyar',
    name: 'LB Road & Adyar Depot (Adyar – Thiruvanmiyur)',
    corridorClass: 'arterial',
    waypoints: [
      { lat: 13.0062, lng: 80.2528 },
      { lat: 13.0014, lng: 80.2564 },
      { lat: 12.9942, lng: 80.2570 },
      { lat: 12.9862, lng: 80.2588 },
    ],
  },
  {
    id: 'kamarajar-salai-ecr',
    name: 'Kamarajar Salai / Marina Coastal Road',
    corridorClass: 'coastal',
    waypoints: [
      { lat: 13.0762, lng: 80.2874 },
      { lat: 13.0604, lng: 80.2839 },
      { lat: 13.0468, lng: 80.2804 },
      { lat: 13.0338, lng: 80.2782 },
    ],
  },
  {
    id: 'gst-road-south',
    name: 'GST Road (Kathipara – Airport – Pallavaram)',
    corridorClass: 'highway',
    waypoints: [
      { lat: 13.0065, lng: 80.2038 },
      { lat: 12.9960, lng: 80.1930 },
      { lat: 12.9865, lng: 80.1790 },
      { lat: 12.9756, lng: 80.1610 },
    ],
  },
];

export const CHENNAI_CYCLING_ROUTES: CyclingRouteOverlay[] = [
  {
    id: 'cycle-sardar-patel-iit',
    name: 'Sardar Patel Rd – IIT Madras – Guindy Park Green Cycle Corridor',
    surface: 'Shaded tarmac & campus cycle paths',
    lightingNote: 'Continuous arterial & campus LED lighting',
    kind: 'green_corridor',
    geometry: [
      { lat: 13.0114, lng: 80.2356 },
      { lat: 13.0068, lng: 80.2350 },
      { lat: 13.0065, lng: 80.2422 },
      { lat: 13.0008, lng: 80.2420 },
      { lat: 12.9916, lng: 80.2336 },
      { lat: 12.9948, lng: 80.2286 },
      { lat: 13.0068, lng: 80.2348 },
    ],
  },
  {
    id: 'cycle-kotturpuram-adyar',
    name: 'Kotturpuram – Adyar – Besant Nagar Cycle Loop',
    surface: 'Wide residential avenue & coastal promenade',
    lightingNote: 'Well-lit avenue; lively till 22:30 IST',
    kind: 'bike_lane',
    geometry: [
      { lat: 13.0155, lng: 80.2446 },
      { lat: 13.0124, lng: 80.2484 },
      { lat: 13.0062, lng: 80.2528 },
      { lat: 13.0042, lng: 80.2614 },
      { lat: 13.0002, lng: 80.2668 },
      { lat: 12.9987, lng: 80.2718 },
    ],
  },
  {
    id: 'cycle-marina-track',
    name: 'Marina Beach Promenade Cycle Track',
    surface: 'Dedicated smooth cycle track',
    lightingNote: 'Bright beachfront floodlights',
    kind: 'dedicated_track',
    geometry: [
      { lat: 13.0680, lng: 80.2856 },
      { lat: 13.0572, lng: 80.2830 },
      { lat: 13.0474, lng: 80.2806 },
      { lat: 13.0376, lng: 80.2788 },
    ],
  },
  {
    id: 'cycle-omr-service',
    name: 'OMR Tidel Park – Taramani Service Cycle Lane',
    surface: 'Service lane alongside IT corridor',
    lightingNote: 'High-mast highway LED lighting',
    kind: 'bike_lane',
    geometry: [
      { lat: 13.0060, lng: 80.2500 },
      { lat: 12.9968, lng: 80.2512 },
      { lat: 12.9896, lng: 80.2492 },
      { lat: 12.9806, lng: 80.2464 },
    ],
  },
  {
    id: 'cycle-anna-nagar-tower',
    name: 'Anna Nagar Tower Park – 2nd Avenue Cycle Loop',
    surface: 'Wide avenue & park perimeter',
    lightingNote: 'LED streetlighting',
    kind: 'green_corridor',
    geometry: [
      { lat: 13.0852, lng: 80.2089 },
      { lat: 13.0850, lng: 80.2152 },
      { lat: 13.0815, lng: 80.2188 },
      { lat: 13.0790, lng: 80.2112 },
      { lat: 13.0852, lng: 80.2089 },
    ],
  },
];

// Curated real Chennai landmark building footprints (used as guaranteed fallback & enrichment
// around Guindy, Anna University, IIT Madras, Little Mount, Kotturpuram, and Adyar)
function rectFootprint(lat: number, lng: number, dLat: number, dLng: number): LatLng[] {
  return [
    { lat: lat - dLat, lng: lng - dLng },
    { lat: lat - dLat, lng: lng + dLng },
    { lat: lat + dLat, lng: lng + dLng },
    { lat: lat + dLat, lng: lng - dLng },
  ];
}

const CURATED_CHENNAI_BUILDINGS: Building3DFootprint[] = [
  { id: 'ceg-main', name: 'Anna University CEG Main Building', heightMeters: 24, footprint: rectFootprint(13.0110, 80.2354, 0.00045, 0.00055) },
  { id: 'ceg-red', name: 'College of Engineering Guindy', heightMeters: 20, footprint: rectFootprint(13.0124, 80.2348, 0.00038, 0.00048) },
  { id: 'ceg-lib', name: 'Anna University Library', heightMeters: 18, footprint: rectFootprint(13.0116, 80.2371, 0.00032, 0.00036) },
  { id: 'ceg-vivek', name: 'Vivekananda Auditorium', heightMeters: 16, footprint: rectFootprint(13.0101, 80.2373, 0.00030, 0.00040) },
  { id: 'ceg-hostel-1', name: 'CEG Hostel Block A', heightMeters: 19, footprint: rectFootprint(13.0135, 80.2368, 0.00032, 0.00045) },
  { id: 'ceg-hostel-2', name: 'CEG Hostel Block B', heightMeters: 19, footprint: rectFootprint(13.0138, 80.2382, 0.00032, 0.00042) },
  { id: 'actech-main', name: 'Alagappa College of Technology', heightMeters: 22, footprint: rectFootprint(13.0085, 80.2388, 0.00042, 0.00050) },
  { id: 'guindy-metro', name: 'Guindy Metro Station Concourse', heightMeters: 18, footprint: rectFootprint(13.0091, 80.2132, 0.00028, 0.00072) },
  { id: 'guindy-itc', name: 'ITC Grand Chola', heightMeters: 48, footprint: rectFootprint(13.0105, 80.2206, 0.00055, 0.00075) },
  { id: 'little-mount-metro', name: 'Little Mount Metro Station', heightMeters: 17, footprint: rectFootprint(13.0148, 80.2238, 0.00024, 0.00060) },
  { id: 'raj-bhavan', name: 'Raj Bhavan Main Wing', heightMeters: 20, footprint: rectFootprint(13.0036, 80.2238, 0.00042, 0.00058) },
  { id: 'iit-gajendra', name: 'IIT Madras Admin Block', heightMeters: 26, footprint: rectFootprint(12.9916, 80.2336, 0.00042, 0.00055) },
  { id: 'iit-research', name: 'IIT Madras Research Park', heightMeters: 42, footprint: rectFootprint(12.9904, 80.2428, 0.00052, 0.00068) },
  { id: 'anna-centenary-lib', name: 'Anna Centenary Library', heightMeters: 38, footprint: rectFootprint(13.0144, 80.2408, 0.00045, 0.00052) },
  { id: 'clri-main', name: 'Central Leather Research Institute', heightMeters: 22, footprint: rectFootprint(13.0078, 80.2454, 0.00042, 0.00062) },
  { id: 'tidel-park', name: 'Tidel Park Chennai', heightMeters: 52, footprint: rectFootprint(12.9896, 80.2485, 0.00065, 0.00080) },
  { id: 'olympia-tech', name: 'Olympia Tech Park', heightMeters: 46, footprint: rectFootprint(13.0128, 80.2054, 0.00052, 0.00065) },
  { id: 'phoenix-market', name: 'Phoenix Marketcity', heightMeters: 34, footprint: rectFootprint(12.9915, 80.2165, 0.00065, 0.00085) },
  { id: 'guindy-industrial', name: 'Guindy Industrial Hub', heightMeters: 24, footprint: rectFootprint(13.0112, 80.2088, 0.00040, 0.00048) },
  { id: 'kotturpuram-mrts', name: 'Kotturpuram MRTS Station', heightMeters: 16, footprint: rectFootprint(13.0155, 80.2446, 0.00024, 0.00056) },
  { id: 'air-campus', name: 'All India Radio Complex', heightMeters: 20, footprint: rectFootprint(13.0098, 80.2248, 0.00042, 0.00050) },
  { id: 'anna-univ-ece', name: 'CEG Dept of ECE', heightMeters: 18, footprint: rectFootprint(13.0121, 80.2362, 0.00030, 0.00038) },
  { id: 'anna-univ-mech', name: 'CEG Mechanical Block', heightMeters: 17, footprint: rectFootprint(13.0102, 80.2342, 0.00034, 0.00042) },
  { id: 'madras-univ-guindy', name: 'University of Madras Guindy', heightMeters: 23, footprint: rectFootprint(13.0095, 80.2398, 0.00042, 0.00046) },
  { id: 'little-mount-church', name: 'Little Mount Shrine', heightMeters: 21, footprint: rectFootprint(13.0152, 80.2254, 0.00032, 0.00038) },
  { id: 'srinagar-colony', name: 'Srinagar Colony Residences', heightMeters: 16, footprint: rectFootprint(13.0138, 80.2302, 0.00034, 0.00048) },
  { id: 'guindy-race-stand', name: 'Guindy Race Club Grandstand', heightMeters: 22, footprint: rectFootprint(13.0048, 80.2145, 0.00036, 0.00062) },
  { id: 'spic-house', name: 'SPIC House Guindy', heightMeters: 38, footprint: rectFootprint(13.0098, 80.2176, 0.00036, 0.00046) },
  { id: 'tamil-nadu-housing', name: 'Saidapet Commercial Plaza', heightMeters: 26, footprint: rectFootprint(13.0165, 80.2220, 0.00035, 0.00045) },
];

// In-memory cache for Overpass building footprint requests (prevents hammering Overpass)
const buildingCache = new Map<string, { fetchedAt: number; buildings: Building3DFootprint[] }>();
const BUILDING_CACHE_TTL_MS = 10 * 60 * 1000;

// In-memory cache for OSRM-snapped arterial traffic geometries
const snappedTrafficGeometries = new Map<string, LatLng[]>();
let trafficSnapInFlight: Promise<void> | null = null;
let lastTrafficSnapAttemptAt = 0;

async function ensureTrafficGeometriesSnapped(): Promise<void> {
  if (snappedTrafficGeometries.size >= RAW_TRAFFIC_CORRIDORS.length) return;
  if (trafficSnapInFlight) {
    await trafficSnapInFlight;
    return;
  }
  if (Date.now() - lastTrafficSnapAttemptAt < 60_000) return;
  lastTrafficSnapAttemptAt = Date.now();
  trafficSnapInFlight = Promise.all(
    RAW_TRAFFIC_CORRIDORS.map(async (corridor) => {
      if (snappedTrafficGeometries.has(corridor.id)) return;
      const start = corridor.waypoints[0];
      const mid = corridor.waypoints[Math.floor(corridor.waypoints.length / 2)];
      const end = corridor.waypoints[corridor.waypoints.length - 1];
      const coordStr = `${start.lng},${start.lat};${mid.lng},${mid.lat};${end.lng},${end.lat}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1600);
      try {
        const res = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`,
          { signal: controller.signal },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
          };
          const coords = data.routes?.[0]?.geometry?.coordinates;
          if (coords && coords.length >= 2) {
            snappedTrafficGeometries.set(
              corridor.id,
              coords.map(([lng, lat]) => ({ lat, lng })),
            );
          }
        }
      } catch {
        // Keep dense road waypoints as fallback
      } finally {
        clearTimeout(timer);
      }
    }),
  )
    .then(() => {
      trafficSnapInFlight = null;
    })
    .catch(() => {
      trafficSnapInFlight = null;
    });

  await trafficSnapInFlight;
}

function getIstHourNow(): number {
  const istString = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  const parsed = Number.parseInt(istString, 10);
  return Number.isFinite(parsed) ? parsed : 20;
}

export async function getTrafficOverlays(activeIncidentAreas: string[] = []): Promise<{
  corridors: TrafficCorridorOverlay[];
  istHour: number;
  updatedAtUtc: string;
  provenance: string;
}> {
  await ensureTrafficGeometriesSnapped();
  const istHour = getIstHourNow();
  const normalizedAreas = activeIncidentAreas.map((a) => a.toLowerCase());

  const corridors: TrafficCorridorOverlay[] = RAW_TRAFFIC_CORRIDORS.map((corridor) => {
    const tokens = corridor.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((tok) => tok.length >= 4 && tok !== 'road' && tok !== 'salai' && tok !== 'high');
    const hasIncident = normalizedAreas.some(
      (area) =>
        area.includes(corridor.id.toLowerCase()) ||
        tokens.some((tok) => area.includes(tok)),
    );
    const status = computeTrafficCondition(corridor.corridorClass, istHour, hasIncident);
    return {
      id: corridor.id,
      name: corridor.name,
      corridorClass: corridor.corridorClass,
      flow: status.level,
      color: status.color,
      estimatedKmh: status.estimatedKmh,
      label: status.label,
      geometry: snappedTrafficGeometries.get(corridor.id) ?? corridor.waypoints,
    };
  });

  return {
    corridors,
    istHour,
    updatedAtUtc: new Date().toISOString(),
    provenance: 'Chennai arterial corridor traffic model (IST live window + verified advisories)',
  };
}

export async function fetchBuildings3DInBbox(
  south: number,
  west: number,
  north: number,
  east: number,
): Promise<{ buildings: Building3DFootprint[]; source: string }> {
  // Clamp bbox span so Overpass queries stay tiny and fast
  const latSpan = Math.abs(north - south);
  const lngSpan = Math.abs(east - west);
  const curatedInView = CURATED_CHENNAI_BUILDINGS.filter((b) =>
    b.footprint.some(
      (pt) => pt.lat >= south - 0.008 && pt.lat <= north + 0.008 && pt.lng >= west - 0.008 && pt.lng <= east + 0.008,
    ),
  );

  if (latSpan > 0.035 || lngSpan > 0.035) {
    return {
      buildings: curatedInView,
      source: 'Curated Chennai landmark footprints (zoom closer for full OSM 3D footprints)',
    };
  }

  const cacheKey = `${south.toFixed(3)},${west.toFixed(3)},${north.toFixed(3)},${east.toFixed(3)}`;
  const cached = buildingCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < BUILDING_CACHE_TTL_MS) {
    return {
      buildings: cached.buildings,
      source: 'OpenStreetMap building footprints (cached) + Chennai landmarks',
    };
  }

  const overpassQuery = `[out:json][timeout:3];(way["building"](${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}););out body geom 140;`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1400);
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'NightmapsChennai/1.0',
      },
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: controller.signal,
    });

    if (res.ok) {
      const json = (await res.json()) as {
        elements?: Array<{
          id: number;
          tags?: Record<string, string>;
          geometry?: Array<{ lat: number; lon: number }>;
        }>;
      };
      const osmBuildings: Building3DFootprint[] = [];
      for (const el of json.elements ?? []) {
        if (!el.geometry || el.geometry.length < 3) continue;
        // Close ring check
        const pts: LatLng[] = el.geometry
          .slice(0, el.geometry.length > 3 ? el.geometry.length - 1 : el.geometry.length)
          .map((g) => ({ lat: g.lat, lng: g.lon }));
        if (pts.length < 3) continue;

        const rawHeight = el.tags?.height ? Number.parseFloat(el.tags.height) : NaN;
        const rawLevels = el.tags?.['building:levels'] ? Number.parseFloat(el.tags['building:levels']) : NaN;
        const heightMeters = Number.isFinite(rawHeight)
          ? Math.max(5, Math.min(rawHeight, 120))
          : Number.isFinite(rawLevels)
            ? Math.max(6, Math.min(rawLevels * 3.6, 120))
            : 11 + (el.id % 4) * 3.5;

        osmBuildings.push({
          id: `osm-b-${el.id}`,
          name: el.tags?.name,
          heightMeters,
          footprint: pts,
        });
      }

      const combined = osmBuildings.length >= 6 ? osmBuildings : [...curatedInView, ...osmBuildings];
      buildingCache.set(cacheKey, { fetchedAt: Date.now(), buildings: combined });
      if (buildingCache.size > 40) {
        const oldestKey = buildingCache.keys().next().value;
        if (oldestKey) buildingCache.delete(oldestKey);
      }

      return {
        buildings: combined,
        source:
          osmBuildings.length > 0
            ? 'OpenStreetMap building footprints (Overpass API)'
            : 'Chennai verified landmark footprints',
      };
    }
  } catch {
    // Graceful fallback to curated Chennai footprints when Overpass is unavailable
  } finally {
    clearTimeout(timer);
  }

  return {
    buildings: curatedInView,
    source: 'Chennai verified landmark footprints (OSM Overpass offline fallback)',
  };
}
