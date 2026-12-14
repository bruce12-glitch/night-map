import React from 'react';
import {
  AlertTriangle,
  Bike,
  Box,
  Car,
  Check,
  Map as MapIcon,
  Mountain,
  Pill,
  Satellite,
  Shield,
  Stethoscope,
  TrainFront,
  X,
} from 'lucide-react';
import {
  is3DBuildingsSupportedAtZoom,
  type MapBaseType,
  type MapDetailToggles,
} from '../domain/mapLayers';
import { t, type Lang } from '../i18n/translations';

interface MapLayersPanelProps {
  lang: Lang;
  baseType: MapBaseType;
  details: MapDetailToggles;
  currentZoom: number;
  buildingsCount: number;
  showPolice: boolean;
  showHospitals: boolean;
  showPharmacies: boolean;
  showReports: boolean;
  onChangeBaseType: (next: MapBaseType) => void;
  onToggleDetail: (key: keyof MapDetailToggles) => void;
  onTogglePolice: (v: boolean) => void;
  onToggleHospitals: (v: boolean) => void;
  onTogglePharmacies: (v: boolean) => void;
  onToggleReports: (v: boolean) => void;
  onClose: () => void;
}

export const MapLayersPanel: React.FC<MapLayersPanelProps> = ({
  lang,
  baseType,
  details,
  currentZoom,
  buildingsCount,
  showPolice,
  showHospitals,
  showPharmacies,
  showReports,
  onChangeBaseType,
  onToggleDetail,
  onTogglePolice,
  onToggleHospitals,
  onTogglePharmacies,
  onToggleReports,
  onClose,
}) => {
  const baseOptions: Array<{
    id: MapBaseType;
    label: string;
    desc: string;
    icon: React.ReactNode;
    swatchClass: string;
  }> = [
    {
      id: 'default',
      label: t(lang, 'mapTypeDefault'),
      desc: t(lang, 'mapTypeDefaultDesc'),
      icon: <MapIcon className="w-4 h-4" aria-hidden="true" />,
      swatchClass:
        'bg-gradient-to-br from-[#F1F3F4] via-[#B9E8C4] to-[#89D4EC] dark:from-[#262B33] dark:via-[#282A2D] dark:to-[#1E2A36] text-[#007B83] dark:text-[#56C8D0]',
    },
    {
      id: 'satellite',
      label: t(lang, 'mapTypeSatellite'),
      desc: t(lang, 'mapTypeSatelliteDesc'),
      icon: <Satellite className="w-4 h-4" aria-hidden="true" />,
      swatchClass:
        'bg-gradient-to-br from-[#162920] via-[#213B2F] to-[#1A2429] text-[#8CE0E5]',
    },
    {
      id: 'terrain',
      label: t(lang, 'mapTypeTerrain'),
      desc: t(lang, 'mapTypeTerrainDesc'),
      icon: <Mountain className="w-4 h-4" aria-hidden="true" />,
      swatchClass:
        'bg-gradient-to-br from-[#B9E8C4] via-[#F1F3F4] to-[#E6E3CF] dark:from-[#2B3726] dark:via-[#2F3A2B] dark:to-[#3A3727] text-[#007B83] dark:text-[#8CE0E5]',
    },
  ];

  const detailOptions: Array<{
    key: keyof MapDetailToggles;
    label: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'transit',
      label: t(lang, 'detailTransit'),
      desc: t(lang, 'detailTransitDesc'),
      icon: <TrainFront className="w-4 h-4" aria-hidden="true" />,
    },
    {
      key: 'traffic',
      label: t(lang, 'detailTraffic'),
      desc: t(lang, 'detailTrafficDesc'),
      icon: <Car className="w-4 h-4" aria-hidden="true" />,
    },
    {
      key: 'bicycling',
      label: t(lang, 'detailBicycling'),
      desc: t(lang, 'detailBicyclingDesc'),
      icon: <Bike className="w-4 h-4" aria-hidden="true" />,
    },
    {
      key: 'buildings3d',
      label: t(lang, 'detailBuildings3d'),
      desc: t(lang, 'detailBuildings3dDesc'),
      icon: <Box className="w-4 h-4" aria-hidden="true" />,
    },
  ];

  const zoomSupports3d = is3DBuildingsSupportedAtZoom(currentZoom);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'layersButton')}
      data-testid="map-layers-panel"
      className="w-[min(376px,calc(100vw-24px))] max-h-[75vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow-lg p-4 space-y-4 text-xs text-[#1F1F1F] dark:text-[#E8EAED]"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'layersButton')}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t(lang, 'close')}
          className="h-8 w-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#35373B] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Section 1: Map type (Default, Satellite, Terrain) */}
      <div className="space-y-2.5">
        <div className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
          {t(lang, 'mapTypeSection')}
        </div>
        <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label={t(lang, 'mapTypeSection')}>
          {baseOptions.map((opt) => {
            const selected = baseType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChangeBaseType(opt.id)}
                className="group text-center flex flex-col items-center gap-1.5"
              >
                <div
                  className={`relative h-14 w-full rounded-xl flex items-center justify-center transition-all ${opt.swatchClass} ${
                    selected
                      ? 'ring-2 ring-[#007B83] dark:ring-[#56C8D0] ring-offset-2 ring-offset-white dark:ring-offset-[#282A2D]'
                      : 'border border-[#DDE5E8] dark:border-[#3C4043] group-hover:border-[#5E6368]'
                  }`}
                >
                  {opt.icon}
                  {selected && (
                    <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#007B83] text-white flex items-center justify-center">
                      <Check className="w-2.5 h-2.5" strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div
                  className={`text-xs font-semibold leading-tight ${
                    selected ? 'text-[#007B83] dark:text-[#56C8D0]' : 'text-[#1F1F1F] dark:text-[#E8EAED]'
                  }`}
                >
                  {opt.label}
                </div>
                <div className="text-[10.5px] leading-snug text-[#5E6368] dark:text-[#9AA0A6] line-clamp-2">
                  {opt.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Map details (Public transport, Traffic, Bicycling, 3D buildings) */}
      <div className="space-y-2.5 pt-3 border-t border-[#E3E8EC] dark:border-[#3C4043]">
        <div className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
          {t(lang, 'mapDetailsSection')}
        </div>
        <div className="space-y-1">
          {detailOptions.map((opt) => {
            const active = details[opt.key];
            return (
              <div key={opt.key}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={active}
                  data-testid={`detail-${opt.key}`}
                  onClick={() => onToggleDetail(opt.key)}
                  className={`w-full rounded-xl px-2.5 py-2 text-left flex items-center gap-3 transition-colors ${
                    active
                      ? 'bg-[#D3F0F4] dark:bg-[#007B83]/25'
                      : 'hover:bg-[#F2F5F7] dark:hover:bg-[#35373B]'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      active
                        ? 'bg-[#007B83] text-white'
                        : 'bg-[#F2F5F7] dark:bg-[#35373B] text-[#5E6368] dark:text-[#BDC1C6]'
                    }`}
                  >
                    {opt.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[13px] font-semibold leading-tight ${
                        active ? 'text-[#004F54] dark:text-[#8CE0E5]' : 'text-[#1F1F1F] dark:text-[#E8EAED]'
                      }`}
                    >
                      {opt.label}
                    </div>
                    <div className="text-[11px] leading-snug text-[#5E6368] dark:text-[#9AA0A6] mt-0.5">
                      {opt.desc}
                    </div>
                  </div>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                      active ? 'bg-[#007B83] justify-end' : 'bg-[#DDE5E8] dark:bg-[#5E6368] justify-start'
                    }`}
                    aria-hidden="true"
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
                  </span>
                </button>

                {opt.key === 'traffic' && active && (
                  <div className="mx-2.5 my-1 px-2.5 py-1.5 rounded-lg bg-[#F2F5F7] dark:bg-[#1F2022] flex items-center justify-between text-[11px] text-[#5E6368] dark:text-[#BDC1C6]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1.5 rounded-sm bg-[#146C2E]" />
                      {t(lang, 'trafficLegendFast')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1.5 rounded-sm bg-[#F59E0B]" />
                      {t(lang, 'trafficLegendModerate')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1.5 rounded-sm bg-[#D93025]" />
                      {t(lang, 'trafficLegendHeavy')}
                    </span>
                  </div>
                )}

                {opt.key === 'buildings3d' && active && (
                  <div className="mx-2.5 my-1 px-2.5 py-1.5 rounded-lg bg-[#EEF4FA] dark:bg-[#1F2022] text-[11px] text-[#1F1F1F] dark:text-[#9AA0A6]">
                    {zoomSupports3d
                      ? `${t(lang, 'buildings3dActiveHint')}${buildingsCount > 0 ? ` (${buildingsCount})` : ''}`
                      : t(lang, 'buildings3dZoomHint')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 3: Safety pins */}
      <div className="space-y-2 pt-3 border-t border-[#E3E8EC] dark:border-[#3C4043]">
        <div className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
          {t(lang, 'safetyPinsSection')}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex items-center justify-between gap-1.5 px-2 py-2 rounded-lg hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] cursor-pointer">
            <span className="flex items-center gap-1.5 font-medium text-[11.5px] leading-tight text-[#1F1F1F] dark:text-[#E8EAED] min-w-0">
              <Shield className="w-3.5 h-3.5 text-[#007B83] shrink-0" aria-hidden="true" />
              <span>{t(lang, 'layerPolice')}</span>
            </span>
            <input
              type="checkbox"
              checked={showPolice}
              onChange={(e) => onTogglePolice(e.target.checked)}
              className="accent-[#007B83] w-3.5 h-3.5 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between gap-1.5 px-2 py-2 rounded-lg hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] cursor-pointer">
            <span className="flex items-center gap-1.5 font-medium text-[11.5px] leading-tight text-[#1F1F1F] dark:text-[#E8EAED] min-w-0">
              <Stethoscope className="w-3.5 h-3.5 text-[#D93025] shrink-0" aria-hidden="true" />
              <span>{t(lang, 'layerHospitals')}</span>
            </span>
            <input
              type="checkbox"
              checked={showHospitals}
              onChange={(e) => onToggleHospitals(e.target.checked)}
              className="accent-[#007B83] w-3.5 h-3.5 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between gap-1.5 px-2 py-2 rounded-lg hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] cursor-pointer">
            <span className="flex items-center gap-1.5 font-medium text-[11.5px] leading-tight text-[#1F1F1F] dark:text-[#E8EAED] min-w-0">
              <Pill className="w-3.5 h-3.5 text-[#146C2E] shrink-0" aria-hidden="true" />
              <span>{t(lang, 'layerPharmacies')}</span>
            </span>
            <input
              type="checkbox"
              checked={showPharmacies}
              onChange={(e) => onTogglePharmacies(e.target.checked)}
              className="accent-[#007B83] w-3.5 h-3.5 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between gap-1.5 px-2 py-2 rounded-lg hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] cursor-pointer">
            <span className="flex items-center gap-1.5 font-medium text-[11.5px] leading-tight text-[#1F1F1F] dark:text-[#E8EAED] min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#E8710A] shrink-0" aria-hidden="true" />
              <span>{t(lang, 'layerReports')}</span>
            </span>
            <input
              type="checkbox"
              checked={showReports}
              onChange={(e) => onToggleReports(e.target.checked)}
              className="accent-[#007B83] w-3.5 h-3.5 shrink-0"
            />
          </label>
        </div>
      </div>
    </div>
  );
};
