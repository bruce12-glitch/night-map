import React, { useEffect, useRef, useState } from 'react';
import { Check, Home, LocateFixed, MapPin, Navigation, Search, Trash2, X } from 'lucide-react';
import { commuterApi, type UnifiedPlaceResult } from '../lib/commuterApi';
import { formatUserFacingError } from '../lib/firebase';
import type { SavedPlaceDoc } from '../lib/firestoreService';
import type { LatLng } from '../domain/types';
import { t, type Lang } from '../i18n/translations';

interface SetHomeModalProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  homePlace: SavedPlaceDoc | null;
  userGps: LatLng | null;
  currentCenter: LatLng;
  gpsBusy?: boolean;
  onRequestGps: () => void;
  onSaveHome: (home: { label: string; address: string; lat: number; lng: number }) => Promise<void>;
  onDeleteHome: (id: string) => Promise<void>;
  onNavigateHome: (home: SavedPlaceDoc) => void;
}

const INPUT_CLASS =
  'w-full h-10 rounded-lg bg-[#F2F5F7] dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#3C4043] px-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]';

export const SetHomeModal: React.FC<SetHomeModalProps> = ({
  open,
  onClose,
  lang,
  homePlace,
  userGps,
  currentCenter,
  gpsBusy = false,
  onRequestGps,
  onSaveHome,
  onDeleteHome,
  onNavigateHome,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<UnifiedPlaceResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [label, setLabel] = useState(homePlace?.label || 'Home');
  const [address, setAddress] = useState(homePlace?.address || '');
  const [coords, setCoords] = useState<LatLng>(
    homePlace ? { lat: homePlace.lat, lng: homePlace.lng } : userGps ?? currentCenter,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setLabel(homePlace?.label || 'Home');
      setAddress(homePlace?.address || '');
      setCoords(homePlace ? { lat: homePlace.lat, lng: homePlace.lng } : userGps ?? currentCenter);
      setSearchQuery('');
      setError(null);
    }
  }, [open, homePlace, userGps, currentCenter]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await commuterApi.searchLocations(searchQuery);
        if (!cancelled) setSuggestions(res.slice(0, 6));
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, searchQuery]);

  if (!open) return null;

  const handleUseCurrentGps = () => {
    if (userGps) {
      setCoords(userGps);
      setAddress(`Current GPS (${userGps.lat.toFixed(5)}, ${userGps.lng.toFixed(5)})`);
      if (!label.trim()) setLabel('Home');
      setError(null);
    } else {
      onRequestGps();
      setCoords(currentCenter);
      setAddress(`Chennai Location (${currentCenter.lat.toFixed(5)}, ${currentCenter.lng.toFixed(5)})`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (label.trim().length < 2 || address.trim().length < 3) {
      setError('Enter a Home label and pick or type your Chennai address.');
      return;
    }
    setSaving(true);
    try {
      await onSaveHome({
        label: label.trim(),
        address: address.trim(),
        lat: coords.lat,
        lng: coords.lng,
      });
      onClose();
    } catch (err) {
      setError(formatUserFacingError(err, 'Unable to save Home right now.'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveHome = async (id: string) => {
    setError(null);
    setSaving(true);
    try {
      await onDeleteHome(id);
    } catch (err) {
      setError(formatUserFacingError(err, 'Unable to remove saved Home right now.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'setHomeTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[760] flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-[26px] sm:rounded-[24px] bg-white dark:bg-[#282A2D] gmap-shadow-lg divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
        {/* Header */}
        <div className="px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-[#D3F0F4] dark:bg-[#007B83]/30 text-[#007B83] dark:text-[#56C8D0] flex items-center justify-center shrink-0">
              <Home className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                {t(lang, 'setHomeTitle')}
              </h2>
              <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'setHomeSubtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="h-9 w-9 rounded-full bg-[#F2F5F7] dark:bg-[#303134] hover:bg-[#E3E8EC] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Existing Home Quick Actions */}
        {homePlace && (
          <div className="px-5 py-3.5 bg-[#EEF4FA] dark:bg-[#24323F] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-[#007B83] dark:text-[#56C8D0]">
                {homePlace.label}
              </div>
              <div className="text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                {homePlace.address}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onNavigateHome(homePlace);
                  onClose();
                }}
                className="h-9 px-3.5 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-[12px] font-medium inline-flex items-center gap-1.5"
              >
                <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                {t(lang, 'goHome')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleRemoveHome(homePlace.id)}
                aria-label="Remove saved Home"
                className="h-9 w-9 rounded-full hover:bg-[#FCE8E6] dark:hover:bg-[#D93025]/20 text-[#5E6368] hover:text-[#D93025] flex items-center justify-center disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Search Chennai Address / Transit Stop */}
        <div className="px-5 py-4 space-y-2.5">
          <div className="relative">
            <Search
              className="w-4 h-4 text-[#5E6368] dark:text-[#9AA0A6] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Adyar, Velachery, Anna Nagar, Guindy..."
              className="w-full h-10 pl-10 pr-3 rounded-full bg-[#F2F5F7] dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#3C4043] text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]"
            />
          </div>

          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={gpsBusy}
            className="w-full h-9 px-3.5 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] text-[12px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LocateFixed className={`w-3.5 h-3.5 ${gpsBusy ? 'animate-spin' : ''}`} />
            {t(lang, 'useCurrentAsHome')}
          </button>

          {suggestions.length > 0 && (
            <div className="rounded-xl border border-[#E3E8EC] dark:border-[#3C4043] max-h-40 overflow-y-auto divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
              {searching && (
                <div className="px-3 py-2 text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
                  Searching Chennai directory...
                </div>
              )}
              {suggestions.map((place) => (
                <button
                  key={place.id}
                  type="button"
                  onClick={() => {
                    setAddress(`${place.name}${place.subtitle ? `, ${place.subtitle}` : ''}`);
                    setCoords({ lat: place.lat, lng: place.lng });
                    if (!label.trim()) setLabel('Home');
                    setError(null);
                  }}
                  className="w-full px-3 py-2 flex items-start gap-2.5 text-left hover:bg-[#F2F5F7] dark:hover:bg-[#303134] transition-colors"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#5E6368] dark:text-[#9AA0A6] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                      {place.name}
                    </div>
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] truncate">
                      {place.subtitle}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Confirm & Save Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="px-5 py-4 space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 text-[12px]">
              <span className="font-medium text-[#5E6368] dark:text-[#9AA0A6]">Label</span>
              <input
                type="text"
                required
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Home"
                className={INPUT_CLASS}
              />
            </label>
            <label className="col-span-2 space-y-1 text-[12px]">
              <span className="font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'placeAddress')}
              </span>
              <input
                type="text"
                required
                maxLength={180}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, apartment, or nearby landmark"
                className={INPUT_CLASS}
              />
            </label>
          </div>

          <div className="text-[11px] text-[#80868B] tabular-nums">
            Coordinates: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
          </div>

          {error && <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] text-[12px] font-medium text-[#1F1F1F] dark:text-[#E8EAED]"
            >
              {t(lang, 'close')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Saving...' : t(lang, 'saveHomeButton')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
