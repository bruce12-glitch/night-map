import React from 'react';
import {
  Accessibility,
  ArrowLeft,
  Banknote,
  BedDouble,
  Clock,
  Navigation,
  Pill,
  Shield,
  Stethoscope,
  TrainFront,
  Utensils,
  X,
} from 'lucide-react';
import { t, type Lang } from '../i18n/translations';
import type { NearbyExplorerCategory, UnifiedPlaceResult } from '../lib/commuterApi';

interface NearbyPlacesDrawerProps {
  lang: Lang;
  category: NearbyExplorerCategory;
  places: UnifiedPlaceResult[];
  loading: boolean;
  onChangeCategory: (category: NearbyExplorerCategory) => void;
  onSelectPlace: (place: UnifiedPlaceResult) => void;
  onDirectionsTo: (place: UnifiedPlaceResult) => void;
  onClose: () => void;
}

function formatDist(metres?: string): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

export const NearbyPlacesDrawer: React.FC<NearbyPlacesDrawerProps> = ({
  lang,
  category,
  places,
  loading,
  onChangeCategory,
  onSelectPlace,
  onDirectionsTo,
  onClose,
}) => {
  const categories: Array<{
    id: NearbyExplorerCategory;
    label: string;
    icon: typeof Stethoscope;
  }> = [
    { id: 'hospital', label: t(lang, 'nearbyHospitals'), icon: Stethoscope },
    { id: 'pharmacy', label: t(lang, 'nearbyPharmacies'), icon: Pill },
    { id: 'atm', label: t(lang, 'nearbyAtms'), icon: Banknote },
    { id: 'food', label: t(lang, 'nearbyFood'), icon: Utensils },
    { id: 'transit', label: t(lang, 'nearbyTransit'), icon: TrainFront },
    { id: 'police', label: t(lang, 'filterPolice'), icon: Shield },
    { id: 'hostel', label: t(lang, 'nearbyHostels'), icon: BedDouble },
  ];

  return (
    <div
      data-testid="nearby-places-drawer"
      className="flex flex-col h-full bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED]"
    >
      {/* Header */}
      <div className="px-3.5 pt-2.5 pb-2 border-b border-[#E3E8EC] dark:border-[#3C4043] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-2.5 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] inline-flex items-center gap-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>{t(lang, 'nearbyPlacesTitle')}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="h-8 w-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#35373B] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeCategory(cat.id)}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                    : 'bg-[#F2F5F7] dark:bg-[#282A2D] text-[#5E6368] dark:text-[#BDC1C6] hover:bg-[#E3E8EC] dark:hover:bg-[#35373B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
        {loading && (
          <div className="px-4 py-10 text-center text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
            {t(lang, 'loadingNearby')}
          </div>
        )}

        {!loading && places.length === 0 && (
          <div className="px-4 py-10 text-center text-xs text-[#5E6368] dark:text-[#9AA0A6]">
            {t(lang, 'noNearbyFound')}
          </div>
        )}

        {!loading &&
          places.map((place) => (
            <div
              key={place.id}
              className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-[#F2F5F7]/70 dark:hover:bg-[#282A2D]/70 transition-colors"
            >
              <button
                type="button"
                onClick={() => onSelectPlace(place)}
                className="flex-1 min-w-0 text-left space-y-1 focus-visible:outline-none"
              >
                <div className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] leading-snug truncate">
                  {lang === 'ta' && place.tamilName ? place.tamilName : place.name}
                </div>
                <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                  {place.address || place.subtitle}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#5E6368] dark:text-[#9AA0A6]">
                  {place.walkMinutes != null && (
                    <span className="font-semibold text-[#007B83] dark:text-[#56C8D0] tabular-nums">
                      {place.walkMinutes} min · {formatDist(place.distanceMetres)}
                    </span>
                  )}
                  {place.openHours && (
                    <span className="inline-flex items-center gap-1 text-[#146C2E] dark:text-[#6DD58C] font-medium truncate max-w-[175px]">
                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{place.openHours}</span>
                    </span>
                  )}
                  {place.stepFreeEntry === true && (
                    <span className="inline-flex items-center gap-0.5 text-[#007B83] dark:text-[#56C8D0] font-medium">
                      <Accessibility className="w-3 h-3" aria-hidden="true" />
                      {t(lang, 'stepFreeShort')}
                    </span>
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onDirectionsTo(place)}
                aria-label={`${t(lang, 'directionsAction')} to ${place.name}`}
                title={t(lang, 'directionsAction')}
                className="h-9 w-9 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] flex items-center justify-center shrink-0 mt-0.5 transition-colors"
              >
                <Navigation className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ))}
      </div>
    </div>
  );
};
