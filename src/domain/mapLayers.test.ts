import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTrafficCondition,
  countActiveMapDetails,
  DEFAULT_MAP_LAYER_STATE,
  getBaseLayerConfig,
  is3DBuildingsSupportedAtZoom,
  parsePersistedMapLayerState,
  projectBuilding3DExtrusion,
} from './mapLayers';

test('getBaseLayerConfig returns distinct tile configs and non-inverted classes for satellite/terrain', () => {
  const def = getBaseLayerConfig('default');
  const sat = getBaseLayerConfig('satellite');
  const ter = getBaseLayerConfig('terrain');

  assert.equal(def.tileClassName, 'nightmaps-tile-default');
  assert.ok(def.tileUrl.includes('World_Street_Map'));
  assert.ok(def.attribution.includes('OpenStreetMap'));

  assert.equal(sat.tileClassName, 'nightmaps-tile-satellite');
  assert.ok(sat.tileUrl.includes('World_Imagery'));
  assert.ok(sat.labelsOverlayUrl && sat.labelsOverlayUrl.includes('World_Boundaries_and_Places'));

  assert.equal(ter.tileClassName, 'nightmaps-tile-terrain');
  assert.ok(ter.tileUrl.includes('opentopomap.org'));
});

test('computeTrafficCondition classifies IST peak, late-night, and active incident conditions accurately', () => {
  const lateNight = computeTrafficCondition('highway', 23, false);
  assert.equal(lateNight.level, 'free');
  assert.equal(lateNight.color, '#10B981');

  const eveningPeak = computeTrafficCondition('arterial', 18, false);
  assert.equal(eveningPeak.level, 'heavy');
  assert.equal(eveningPeak.color, '#EF4444');

  const coastalEvening = computeTrafficCondition('coastal', 18, false);
  assert.equal(coastalEvening.level, 'moderate');

  const incident = computeTrafficCondition('coastal', 2, true);
  assert.equal(incident.level, 'heavy');
  assert.ok(incident.label.includes('Incident'));
});

test('projectBuilding3DExtrusion enforces minimum zoom and produces roof, walls, and shadow', () => {
  const footprint = [
    { x: 100, y: 100 },
    { x: 140, y: 100 },
    { x: 140, y: 130 },
    { x: 100, y: 130 },
  ];

  assert.equal(is3DBuildingsSupportedAtZoom(14), false);
  assert.equal(projectBuilding3DExtrusion(footprint, 20, 14), null);

  assert.equal(is3DBuildingsSupportedAtZoom(16), true);
  const extruded = projectBuilding3DExtrusion(footprint, 24, 16);
  assert.ok(extruded);
  assert.equal(extruded.roof.length, 4);
  assert.equal(extruded.walls.length, 4);
  assert.equal(extruded.shadow.length, 4);
  assert.ok(extruded.roof[0].y < footprint[0].y, 'Roof must be raised above base footprint');
  assert.ok(extruded.extrusionPx > 5 && extruded.extrusionPx <= 84);
});

test('parsePersistedMapLayerState safely restores valid state and falls back on malformed JSON', () => {
  assert.deepEqual(parsePersistedMapLayerState(null), DEFAULT_MAP_LAYER_STATE);
  assert.deepEqual(parsePersistedMapLayerState('{bad-json'), DEFAULT_MAP_LAYER_STATE);

  const restored = parsePersistedMapLayerState(
    JSON.stringify({
      baseType: 'satellite',
      details: { transit: true, traffic: false, bicycling: true, buildings3d: true },
    }),
  );
  assert.equal(restored.baseType, 'satellite');
  assert.equal(countActiveMapDetails(restored.details), 3);
});
