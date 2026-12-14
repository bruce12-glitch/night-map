import React, { useState } from 'react';
import { Loader2, MapPin, Sparkles } from 'lucide-react';
import type { LatLng } from '../domain/types';
import { useGooglePlaceAutocomplete, type GoogleAutocompleteItem } from '../hooks/useGooglePlaceAutocomplete';
import type { UnifiedPlaceResult } from '../lib/commuterApi';

interface GooglePlacesSuggestionsListProps {
  query: string;
  biasCenter: LatLng;
  language: 'en' | 'ta';
  onSelectResolvedPlace: (place: UnifiedPlaceResult) => void;
  onInspectResolvedPlace?: (place: UnifiedPlaceResult) => void;
}

/**
 * Renders live Google Places API (New) autocomplete suggestions inside the search dropdown.
 * Must only be mounted when Google Maps <APIProvider> is active.
 */
export const GooglePlacesSuggestionsList: React.FC<GooglePlacesSuggestionsListProps> = ({
  query,
  biasCenter,
  language,
  onSelectResolvedPlace,
  onInspectResolvedPlace,
}) => {
  const { suggestions, isLoading, resolveSuggestionToPlace } = useGooglePlaceAutocomplete(
    query,
    biasCenter,
    query.trim().length >= 2,
    language,
  );
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  if (query.trim().length < 2) return null;
  if (!isLoading && suggestions.length === 0) return null;

  const handlePick = async (item: GoogleAutocompleteItem, mode: 'route' | 'inspect') => {
    setResolvingId(item.placeId);
    try {
      const resolved = await resolveSuggestionToPlace(item);
      if (!resolved) return;
      if (mode === 'inspect' && onInspectResolvedPlace) {
        onInspectResolvedPlace(resolved);
      } else {
        onSelectResolvedPlace(resolved);
      }
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div className="bg-[#EEF4FA]/60 dark:bg-[#1E2A33]/70">
      <div className="px-4 py-1.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-[#007B83] dark:text-[#8CE0E5]">
        <span className="inline-flex items-center gap-1">
          <Sparkles className="w-3 h-3" aria-hidden="true" />
          Live Place Suggestions
        </span>
        {isLoading && <Loader2 className="w-3 h-3 animate-spin" />}
      </div>
      <div className="divide-y divide-[#E3E8EC] dark:divide-[#2D2F31]">
        {suggestions.map((item) => {
          const busy = resolvingId === item.placeId;
          return (
            <div
              key={item.placeId}
              className="px-4 py-2.5 flex items-center gap-2 hover:bg-[#D3F0F4]/45 dark:hover:bg-[#007B83]/20 transition-colors"
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePick(item, 'route')}
                className="flex-1 min-w-0 flex items-start gap-3 text-left"
              >
                <div className="mt-0.5 text-[#007B83] dark:text-[#56C8D0] shrink-0">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                    {item.mainText}
                  </div>
                  {item.secondaryText && (
                    <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                      {item.secondaryText}
                    </div>
                  )}
                </div>
              </button>
              {onInspectResolvedPlace && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePick(item, 'inspect')}
                  className="h-7 px-2.5 rounded-full bg-white dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] text-[11px] font-semibold text-[#004F54] dark:text-[#8CE0E5] shrink-0 hover:bg-[#D3F0F4] transition-colors"
                >
                  Details
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
