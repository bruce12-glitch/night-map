import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveVectorMapConfig, sanitizePmtilesUrl } from './vectorMapStyle.ts';

test('sanitizePmtilesUrl accepts safe https/relative paths and rejects unsafe schemes', () => {
  assert.equal(sanitizePmtilesUrl('/tiles/chennai.pmtiles'), '/tiles/chennai.pmtiles');
  assert.equal(
    sanitizePmtilesUrl('https://cdn.example.com/chennai.pmtiles'),
    'https://cdn.example.com/chennai.pmtiles',
  );
  assert.equal(sanitizePmtilesUrl('//evil.example/a.pmtiles'), null);
  assert.equal(sanitizePmtilesUrl('javascript:alert(1)'), null);
  assert.equal(sanitizePmtilesUrl('ftp://example.com/a.pmtiles'), null);
  assert.equal(sanitizePmtilesUrl('   '), null);
});

test('resolveVectorMapConfig enables pmtiles vector style and 3D extrusions at zoom >= 15', () => {
  const lightVec = resolveVectorMapConfig({
    pmtilesUrl: 'https://cdn.example.com/chennai.pmtiles',
    baseType: 'default',
    theme: 'light',
    buildings3d: true,
    zoom: 16,
  });
  assert.equal(lightVec.mode, 'pmtiles');
  assert.equal(lightVec.buildingsExtrusionEnabled, true);
  assert.ok(lightVec.style.layers.some((l) => l.id === 'buildings-3d'));
  const bgLight = lightVec.style.layers.find((l) => l.id === 'background');
  assert.equal((bgLight as { paint: { 'background-color': string } }).paint['background-color'], '#F2F5F7');

  const darkVec = resolveVectorMapConfig({
    pmtilesUrl: '/tiles/chennai.pmtiles',
    baseType: 'default',
    theme: 'dark',
    buildings3d: true,
    zoom: 13,
  });
  assert.equal(darkVec.mode, 'pmtiles');
  assert.equal(darkVec.buildingsExtrusionEnabled, false);
  assert.ok(!darkVec.style.layers.some((l) => l.id === 'buildings-3d'));
  const bgDark = darkVec.style.layers.find((l) => l.id === 'background');
  assert.equal((bgDark as { paint: { 'background-color': string } }).paint['background-color'], '#181A1D');
});

test('resolveVectorMapConfig degrades safely to raster_style when pmtilesUrl is missing or unsafe', () => {
  const fallback = resolveVectorMapConfig({
    pmtilesUrl: 'javascript:void(0)',
    baseType: 'default',
    theme: 'dark',
  });
  assert.equal(fallback.mode, 'raster_style');
  assert.ok('base_raster' in fallback.style.sources);

  const sat = resolveVectorMapConfig({
    pmtilesUrl: '/tiles/chennai.pmtiles',
    baseType: 'satellite',
    theme: 'light',
  });
  assert.equal(sat.mode, 'raster_style');
});
