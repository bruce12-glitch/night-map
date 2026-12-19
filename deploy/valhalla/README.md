# Self-Hosted Valhalla (Phase 2 — Dynamic Safety Routing)

Lightweight local/VPS deployment for Nightmaps pedestrian routing (`use_lit`, `type: "wheelchair"`, `step_penalty`, `exclude_polygons`) and GPS `/trace_route` map-matching.

## Quick Start (Linux VPS or Docker Desktop)

```bash
cd deploy/valhalla
docker compose up -d
```

First startup downloads the Southern India OSM PBF extract and builds routing tiles cropped to the Chennai metro bounding box (`79.90..80.40, 12.65..13.35`). Once `/status` responds on `http://127.0.0.1:8002/status`, set:

```env
VALHALLA_URL=http://127.0.0.1:8002
```

When `VALHALLA_URL` is unset or unreachable, Express automatically falls back to OSRM (`/api/v1/valhalla/route` -> `engine: "osrm_fallback"` and `/api/v1/valhalla/trace-route` -> `engine: "raw_fallback"`).
