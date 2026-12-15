import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  MessageSquareQuote,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { LatLng } from '../domain/types';
import type { Lang } from '../i18n/translations';
import { commuterApi, type AskMapsResult } from '../lib/commuterApi';

export interface AskMapsPlaceContext {
  name: string;
  address?: string;
  position: LatLng;
}

interface AskMapsDrawerProps {
  open: boolean;
  lang: Lang;
  referencePosition: LatLng;
  referenceLabel: string;
  placeContext?: AskMapsPlaceContext | null;
  onClose: () => void;
}

interface ConversationTurn {
  id: string;
  question: string;
  result?: AskMapsResult;
  error?: string;
  loading?: boolean;
}

function renderInlineBold(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function SafeMarkdownBlock({ text }: { text: string }) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-[#1F1F1F] dark:text-[#E8EAED]">
      {lines.map((line, i) => {
        const bulletMatch = line.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-0.5">
              <span className="text-[#007B83] dark:text-[#56C8D0] font-bold mt-0.5">•</span>
              <span className="flex-1">{renderInlineBold(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

export const AskMapsDrawer: React.FC<AskMapsDrawerProps> = ({
  open,
  lang,
  referencePosition,
  referenceLabel,
  placeContext = null,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(timer);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns]);

  if (!open) return null;

  const anchorPos = placeContext?.position ?? referencePosition;

  const quickPrompts = placeContext
    ? [
        lang === 'ta'
          ? `${placeContext.name} இப்போது திறந்திருக்கிறதா? இரவில் பாதுகாப்பானதா?`
          : `Is ${placeContext.name} open late tonight and well-lit nearby?`,
        lang === 'ta'
          ? `${placeContext.name} அருகில் 24 மணி நேர மருந்தகம் அல்லது ஏடிஎம் உள்ளதா?`
          : `What 24/7 pharmacy or busy spot is closest to ${placeContext.name}?`,
        lang === 'ta'
          ? `${placeContext.name} அருகில் இரவு ஆட்டோ அல்லது மெட்ரோ வசதி எப்படி?`
          : `How is late-night transit and auto pickup near ${placeContext.name}?`,
      ]
    : [
        lang === 'ta'
          ? 'இப்போது திறந்திருக்கும் 24 மணி நேர மருந்தகம் அருகில் எங்கே?'
          : 'Which 24-hour pharmacies or clinics are open nearby right now?',
        lang === 'ta'
          ? 'இரவு 10 மணிக்கு மேல் திறந்திருக்கும் பாதுகாப்பான உணவகங்கள் எவை?'
          : 'Safe, well-lit late-night food spots open nearby right now?',
        lang === 'ta'
          ? 'அருகிலுள்ள மெட்ரோ அல்லது பேருந்து நிறுத்தம் இரவு எத்தனை மணி வரை இயங்கும்?'
          : 'Nearest active metro, rail, or bus stops with good night lighting?',
      ];

  const submitQuestion = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (!trimmed || busy) return;

    const turnId = `ask-${Date.now()}`;
    setQuestion('');
    setBusy(true);
    setTurns((prev) => [...prev, { id: turnId, question: trimmed, loading: true }]);

    try {
      const result = await commuterApi.askMaps({
        question: trimmed,
        position: anchorPos,
        lang,
        ...(placeContext
          ? { placeContext: { name: placeContext.name, address: placeContext.address } }
          : {}),
      });
      setTurns((prev) =>
        prev.map((item) => (item.id === turnId ? { ...item, loading: false, result } : item)),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Ask Maps right now.';
      setTurns((prev) =>
        prev.map((item) => (item.id === turnId ? { ...item, loading: false, error: msg } : item)),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ask Maps late-night assistant"
      data-testid="ask-maps-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[820] bg-black/40 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
    >
      <div className="w-full md:max-w-[520px] max-h-[85dvh] md:max-h-[82vh] rounded-t-[26px] md:rounded-3xl bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#E3E8EC] dark:border-[#3C4043] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-full bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#007B83] dark:text-[#8CE0E5] flex items-center justify-center shrink-0">
              <Sparkles className="w-4.5 h-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-[#1F1F1F] dark:text-[#E8EAED] leading-tight">
                {lang === 'ta' ? 'Ask Maps · இரவு வழிகாட்டி' : 'Ask Maps'}
              </h2>
              <p className="text-[11.5px] text-[#5E6368] dark:text-[#9AA0A6] truncate">
                {placeContext
                  ? `Grounded around ${placeContext.name}`
                  : `Live map context near ${referenceLabel}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Ask Maps"
            className="w-8 h-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] text-[#5E6368] dark:text-[#E8EAED] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Conversation Area */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {turns.length === 0 && (
            <div className="space-y-3">
              <div className="rounded-2xl bg-[#EEF4FA] dark:bg-[#24323F] px-3.5 py-3 text-xs text-[#1F1F1F] dark:text-[#D9E7F5] leading-relaxed">
                {lang === 'ta'
                  ? 'அருகிலுள்ள 24/7 மருந்தகங்கள், இரவு நேர உணவகங்கள், வெளிச்சம் மற்றும் போக்குவரத்து குறித்து நேரடி வரைபடத் தகவலுடன் கேளுங்கள்.'
                  : 'Ask about open late-night pharmacies, active food spots, safe waiting points, or transit near your Chennai route — grounded in live map data.'}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6]">
                  {lang === 'ta' ? 'விரைவு கேள்விகள்' : 'Suggested late-night questions'}
                </div>
                <div className="flex flex-col gap-1.5">
                  {quickPrompts.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => void submitQuestion(promptText)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl border border-[#DDE5E8] dark:border-[#3C4043] hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D] text-[12.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] transition-colors flex items-center justify-between gap-2"
                    >
                      <span>{promptText}</span>
                      <Sparkles className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {turns.map((turn) => (
            <div key={turn.id} className="space-y-2.5">
              {/* Student Question Bubble */}
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#007B83] text-white px-3.5 py-2.5 text-[13px] font-medium leading-snug">
                  {turn.question}
                </div>
              </div>

              {/* Grounded Answer Card */}
              {turn.loading && (
                <div className="rounded-2xl bg-[#F2F5F7] dark:bg-[#282A2D] px-3.5 py-3 flex items-center gap-2 text-xs text-[#5E6368] dark:text-[#9AA0A6]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#007B83] dark:text-[#56C8D0]" />
                  <span>Checking live places &amp; hours...</span>
                </div>
              )}

              {turn.error && (
                <div className="rounded-2xl bg-[#FCE8E6] dark:bg-[#D93025]/20 px-3.5 py-2.5 text-xs text-[#C5221F] dark:text-[#F28B82]">
                  {turn.error}
                </div>
              )}

              {turn.result && (
                <div className="rounded-2xl bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#E3E8EC] dark:border-[#3C4043] px-3.5 py-3 space-y-3">
                  <SafeMarkdownBlock text={turn.result.answerMarkdown} />

                  {/* Grounded Google Maps Source Chips */}
                  {turn.result.places.length > 0 && (
                    <div className="pt-2 border-t border-[#DDE5E8] dark:border-[#3C4043] space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6] flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" />
                        Verified Place Sources
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {turn.result.places.map((p, idx) => (
                          <a
                            key={`${p.uri}-${idx}`}
                            href={p.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#5F6368] hover:border-[#007B83] text-[11.5px] font-medium text-[#004F54] dark:text-[#8CE0E5] transition-colors"
                          >
                            <span className="truncate max-w-[180px]">{p.title}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Grounded Visitor Review Snippets */}
                  {turn.result.reviewSnippets.length > 0 && (
                    <div className="space-y-1.5">
                      {turn.result.reviewSnippets.slice(0, 2).map((rs, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl bg-white dark:bg-[#1F2022] px-3 py-2 text-[11.5px] text-[#5E6368] dark:text-[#BDC1C6] flex items-start gap-2"
                        >
                          <MessageSquareQuote className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <span className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                              {rs.placeTitle}:{' '}
                            </span>
                            <span>“{rs.snippet}”</span>
                            {rs.uri && (
                              <a
                                href={rs.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="ml-1.5 text-[#007B83] dark:text-[#56C8D0] font-semibold hover:underline"
                              >
                                Source
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[10.5px] text-[#5E6368] dark:text-[#9AA0A6]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Checked {new Date(turn.result.verifiedAtUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span>
                        {turn.result.groundingMode === 'verified_local_directory'
                          ? 'Verified Chennai Directory'
                          : 'Live Map Grounding'}
                      </span>
                    </div>
                    {turn.result.groundingNotice && (
                      <div className="text-[10.5px] text-[#5E6368] dark:text-[#9AA0A6] leading-snug">
                        {turn.result.groundingNotice}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="px-4 py-3 border-t border-[#E3E8EC] dark:border-[#3C4043] bg-white dark:bg-[#1F2022] flex items-center gap-2 shrink-0"
        >
          <input
            ref={inputRef}
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={280}
            placeholder={
              lang === 'ta'
                ? 'அருகிலுள்ள பாதுகாப்பான இடங்களைப் பற்றி கேளுங்கள்...'
                : 'Ask about late-night pharmacies, food, or lighting nearby...'
            }
            aria-label="Ask Maps question"
            className="flex-1 h-10 px-3.5 rounded-full bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#5F6368] text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] dark:placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]"
          />
          <button
            type="submit"
            disabled={busy || question.trim().length < 2}
            aria-label="Send question"
            className="h-10 w-10 rounded-full bg-[#007B83] hover:bg-[#00636A] disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </div>
  );
};
