import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { LatLng } from '../domain/types';
import type { Lang } from '../i18n/translations';
import { commuterApi, type CorridorContextResult } from '../lib/commuterApi';
import { SafeMarkdownBlock } from './AskMapsDrawer';

interface CorridorSafetyContextCardProps {
  lang: Lang;
  originLabel: string;
  destinationLabel: string;
  midpoint: LatLng;
}

/**
 * Collapsible live Google Maps-grounded corridor safety, open-spot, and crowd context card
 * rendered inside ExploreDirectionsPanel (desktop) and RouteBottomSheet (mobile).
 */
export const CorridorSafetyContextCard: React.FC<CorridorSafetyContextCardProps> = ({
  lang,
  originLabel,
  destinationLabel,
  midpoint,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [context, setContext] = useState<CorridorContextResult | null>(null);

  const routeKey = `${originLabel}|${destinationLabel}|${midpoint.lat.toFixed(4)},${midpoint.lng.toFixed(4)}|${lang}`;

  // Reset cached corridor brief when route pair changes
  useEffect(() => {
    setContext(null);
    setError(null);
    setExpanded(false);
  }, [routeKey]);

  const loadContext = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await commuterApi.fetchCorridorContext({
        originLabel,
        destinationLabel,
        midpoint,
        lang,
      });
      setContext(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch live corridor context.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !context && !loading) {
      void loadContext();
    }
  };

  return (
    <div
      data-testid="corridor-context-card"
      className="rounded-2xl bg-[#EEF4FA] dark:bg-[#24323F] border border-[#DDE5E8] dark:border-[#344657] overflow-hidden"
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E8EAED] truncate">
              {lang === 'ta'
                ? 'நேரடி வழித்தட பாதுகாப்பு & மக்கள் நடமாட்டம்'
                : 'Live Corridor Safety & Crowd Context'}
            </div>
            <div className="text-[11px] text-[#5E6368] dark:text-[#BDC1C6] truncate">
              {context
                ? 'Grounded with live nearby places'
                : 'Tap to check open shops, lighting & activity along this walk'}
            </div>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[#5E6368] dark:text-[#BDC1C6] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#5E6368] dark:text-[#BDC1C6] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-3.5 pb-3 pt-1 border-t border-[#DDE5E8]/80 dark:border-[#344657] space-y-2.5">
          {loading && (
            <div className="flex items-center gap-2 py-2 text-xs text-[#5E6368] dark:text-[#BDC1C6]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#007B83] dark:text-[#56C8D0]" />
              <span>Checking live activity along your corridor...</span>
            </div>
          )}

          {error && !loading && (
            <div className="space-y-2">
              <div className="text-xs text-[#C5221F] dark:text-[#F28B82]">{error}</div>
              <button
                type="button"
                onClick={() => void loadContext()}
                className="h-7 px-3 rounded-full bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#5F6368] text-[11px] font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Retry check
              </button>
            </div>
          )}

          {context && !loading && (
            <>
              <SafeMarkdownBlock text={context.summaryMarkdown} />

              {context.places.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6] flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" />
                    Referenced Nearby Places
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {context.places.slice(0, 6).map((p, idx) => (
                      <a
                        key={`${p.uri}-${idx}`}
                        href={p.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#5F6368] hover:border-[#007B83] text-[11px] font-medium text-[#004F54] dark:text-[#8CE0E5] transition-colors"
                      >
                        <span className="truncate max-w-[160px]">{p.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#5E6368] dark:text-[#9AA0A6]">
                  <span>
                    Verified{' '}
                    {new Date(context.verifiedAtUtc).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadContext()}
                    className="inline-flex items-center gap-1 font-semibold text-[#007B83] dark:text-[#56C8D0] hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Refresh
                  </button>
                </div>
                {context.groundingNotice && (
                  <div className="text-[10.5px] text-[#5E6368] dark:text-[#9AA0A6] leading-snug">
                    {context.groundingNotice}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
