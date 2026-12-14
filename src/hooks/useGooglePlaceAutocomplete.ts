import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import type { LatLng } from '../domain/types';
import type { UnifiedPlaceResult } from '../lib/commuterApi';

export interface GoogleAutocompleteItem {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  rawSuggestion: google.maps.places.AutocompleteSuggestion;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  );
}

function dispatchQuotaExceeded(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

function mapGoogleTypesToCategory(types: string[] | undefined): UnifiedPlaceResult['category'] {
  const set = new Set((types ?? []).map((t) => t.toLowerCase()));
  if (set.has('hospital') || set.has('emergency_room') || set.has('doctor')) return 'hospital';
  if (set.has('pharmacy') || set.has('drugstore')) return 'pharmacy';
  if (set.has('police')) return 'police';
  if (set.has('atm') || set.has('bank')) return 'atm';
  if (
    set.has('subway_station') ||
    set.has('train_station') ||
    set.has('bus_station') ||
    set.has('transit_station') ||
    set.has('bus_stop')
  ) {
    return 'transit';
  }
  if (set.has('restaurant') || set.has('cafe') || set.has('bakery') || set.has('meal_takeaway')) {
    return 'food';
  }
  if (set.has('lodging') || set.has('hostel')) return 'hostel';
  if (set.has('university') || set.has('school') || set.has('college')) return 'campus';
  return 'landmark';
}

/**
 * Modern Places API (New) autocomplete hook using AutocompleteSuggestion + AutocompleteSessionToken.
 * Follows @vis.gl/react-google-maps guardrails: debounced >= 280ms, primitive keys, no auto-retry on errors.
 * Docs: https://developers.google.com/maps/documentation/javascript/place-autocomplete-data?utm_campaign=gmp_mcp_codeassist_v1_aistudio
 */
export function useGooglePlaceAutocomplete(
  inputString: string,
  biasCenter: LatLng,
  enabled: boolean,
  language: 'en' | 'ta' = 'en',
) {
  const placesLib = useMapsLibrary('places');

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<GoogleAutocompleteItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();
  const biasLatKey = biasCenter.lat.toFixed(2);
  const biasLngKey = biasCenter.lng.toFixed(2);

  useEffect(() => {
    if (!enabled || !placesLib) {
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setIsLoading(false);
      return;
    }

    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${biasLatKey},${biasLngKey}::${language}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ['in'],
        language,
        region: 'IN',
        locationBias: {
          center: { lat: Number(biasLatKey), lng: Number(biasLngKey) },
          radius: 18000,
        },
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          completed = true;
          const mapped: GoogleAutocompleteItem[] = [];
          for (const suggestion of res.suggestions ?? []) {
            const pred = suggestion.placePrediction;
            if (!pred) continue;
            mapped.push({
              placeId: pred.placeId,
              mainText: pred.mainText?.text || pred.text?.text || '',
              secondaryText: pred.secondaryText?.text || '',
              fullText: pred.text?.text || pred.mainText?.text || '',
              rawSuggestion: suggestion,
            });
          }
          setSuggestions(mapped.slice(0, 6));
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          // Latch lastFetchedKeyRef so failed or rate-limited requests never auto-retry
          setSuggestions([]);
          setIsLoading(false);
          if (isQuotaError(err)) {
            dispatchQuotaExceeded();
          }
          setError(err instanceof Error ? err.message : 'Unable to fetch live place suggestions.');
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === requestKey) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [enabled, placesLib, trimmed, biasLatKey, biasLngKey, language, retryCount]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setSuggestions([]);
    setError(null);
    setIsLoading(false);
  }, []);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resolveSuggestionToPlace = useCallback(
    async (item: GoogleAutocompleteItem): Promise<UnifiedPlaceResult | null> => {
      if (!placesLib || !item.rawSuggestion.placePrediction) return null;
      const place = item.rawSuggestion.placePrediction.toPlace();
      try {
        // Use JS SDK capitalized acronym field names (googleMapsURI) per Places API New SDK spec
        await place.fetchFields({
          fields: [
            'displayName',
            'formattedAddress',
            'location',
            'types',
            'nationalPhoneNumber',
            'regularOpeningHours',
            'rating',
            'userRatingCount',
            'googleMapsURI',
            'accessibilityOptions',
          ],
        });
        resetSession();

        const loc = place.location;
        if (!loc) return null;

        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const openDesc = place.regularOpeningHours?.weekdayDescriptions;
        const todayIdx = (new Date().getDay() + 6) % 7; // Monday=0
        const todayHours = Array.isArray(openDesc) && openDesc[todayIdx] ? openDesc[todayIdx] : undefined;

        const accOpts = place.accessibilityOptions as
          | { hasWheelchairAccessibleEntrance?: boolean | null }
          | null
          | undefined;

        return {
          id: `gplace-${item.placeId}`,
          placeId: item.placeId,
          name: place.displayName || item.mainText || item.fullText,
          subtitle: place.formattedAddress || item.secondaryText || 'Chennai',
          address: place.formattedAddress || item.secondaryText || undefined,
          phone: place.nationalPhoneNumber || undefined,
          openHours: todayHours,
          rating: typeof place.rating === 'number' ? place.rating : undefined,
          userRatingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : undefined,
          googleMapsUri: typeof place.googleMapsURI === 'string' ? place.googleMapsURI : undefined,
          stepFreeEntry:
            typeof accOpts?.hasWheelchairAccessibleEntrance === 'boolean'
              ? accOpts.hasWheelchairAccessibleEntrance
              : null,
          accessibilityNote:
            accOpts?.hasWheelchairAccessibleEntrance === true
              ? 'Lists a wheelchair-accessible entrance.'
              : undefined,
          category: mapGoogleTypesToCategory(place.types),
          lat,
          lng,
          provenance: {
            source: 'Live Places Directory',
            lastVerifiedUtc: new Date().toISOString(),
            reliability: 'official',
          },
        };
      } catch (err: unknown) {
        if (isQuotaError(err)) {
          dispatchQuotaExceeded();
        }
        resetSession();
        return null;
      }
    },
    [placesLib, resetSession],
  );

  return {
    suggestions,
    isLoading,
    error,
    retry,
    resetSession,
    resolveSuggestionToPlace,
  };
}
