import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';

// Chennai metropolitan center bias for Places API (New) autocomplete
const CHENNAI_BIAS_CENTER = { lat: 12.96, lng: 80.18 };
const CHENNAI_BIAS_RADIUS_METRES = 35000;

export interface ResolvedGooglePlace {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  position: { lat: number; lng: number };
}

export interface UseChennaiAutocompleteReturn {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
  resetSession: () => void;
  selectSuggestion: (
    suggestion: google.maps.places.AutocompleteSuggestion,
  ) => Promise<ResolvedGooglePlace | null>;
}

function isQuotaError(err: unknown): boolean {
  const text = String(err instanceof Error ? err.message : err);
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('429') ||
    text.includes('Quota')
  );
}

/**
 * Modern Places API (New) autocomplete hook using AutocompleteSuggestion and
 * AutocompleteSessionToken biased to Chennai, India.
 * Prevents infinite retry loops by latching lastFetchedKeyRef on errors.
 */
export function useChennaiAutocomplete(inputString: string): UseChennaiAutocompleteReturn {
  const placesLib = useMapsLibrary('places');

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();

  useEffect(() => {
    if (!placesLib) return;

    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${retryCount}`;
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
        region: 'in',
        language: 'en',
        locationBias: {
          center: CHENNAI_BIAS_CENTER,
          radius: CHENNAI_BIAS_RADIUS_METRES,
        },
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions ?? []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          if (isQuotaError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setError(err instanceof Error ? err : new Error(String(err)));
        });
    }, 300);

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
  }, [placesLib, trimmed, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setError(null);
    setSuggestions([]);
    setIsLoading(false);
  }, []);

  const selectSuggestion = useCallback(
    async (
      suggestion: google.maps.places.AutocompleteSuggestion,
    ): Promise<ResolvedGooglePlace | null> => {
      if (!placesLib || !suggestion.placePrediction) return null;
      const place = suggestion.placePrediction.toPlace();
      try {
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });
        const loc = place.location;
        if (!loc) return null;
        const resolved: ResolvedGooglePlace = {
          placeId: place.id || suggestion.placePrediction.placeId,
          displayName: place.displayName || suggestion.placePrediction.text.text,
          formattedAddress: place.formattedAddress || suggestion.placePrediction.text.text,
          position: { lat: loc.lat(), lng: loc.lng() },
        };
        resetSession();
        return resolved;
      } catch (err: unknown) {
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setError(err instanceof Error ? err : new Error('Unable to load place details.'));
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
    selectSuggestion,
  };
}
