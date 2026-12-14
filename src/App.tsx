import { useCallback, useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Settings2,
  Car,
  Compass,
  FileText,
  Flag,
  Map as MapIcon,
  Moon,
  PhoneCall,
  Radio,
  ShieldCheck,
  Store,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { CorridorNotice, GraphSnapshot, LatLng, PickupPoint } from './domain/types';
import { api, type SessionInfo } from './lib/api';
import { HelpDirectoryView } from './components/HelpDirectoryView';
import { ModerationQueueView } from './components/ModerationQueueView';
import { PlannerView } from './components/PlannerView';
import { ReportConditionView } from './components/ReportConditionView';
import { ResponseMarketplaceView } from './components/ResponseMarketplaceView';
import { RideHandoffView } from './components/RideHandoffView';
import { SafeWalkView } from './components/SafeWalkView';

type TabId = 'plan' | 'safewalk' | 'response' | 'ride' | 'report' | 'moderate' | 'help';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

const ANONYMOUS_SESSION: SessionInfo = {
  token: null,
  memberId: null,
  displayLabel: 'Anonymous Browsing',
  role: 'anonymous',
  personaId: 'anonymous',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('plan');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [textScale, setTextScale] = useState<'standard' | 'large'>(() => {
    try {
      return window.localStorage.getItem('nightwalk_text_scale') === 'large' ? 'large' : 'standard';
    } catch {
      return 'standard';
    }
  });
  const [textOnlyMode, setTextOnlyMode] = useState<boolean>(false);
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);

  const [session, setSession] = useState<SessionInfo>(ANONYMOUS_SESSION);
  const [sessionBusy, setSessionBusy] = useState<boolean>(false);

  const [graph, setGraph] = useState<GraphSnapshot | null>(null);
  const [activeNotices, setActiveNotices] = useState<CorridorNotice[]>([]);
  const [conditionRevision, setConditionRevision] = useState<number>(1);

  // Cross-screen navigation context (Planner -> Ride, Planner -> SafeWalk, Planner -> Report)
  const [rideContext, setRideContext] = useState<{
    pickup: PickupPoint | null;
    destinationLabel: string;
    destinationPos: LatLng | null;
  }>({
    pickup: null,
    destinationLabel: '',
    destinationPos: null,
  });
  const [safeWalkContext, setSafeWalkContext] = useState<{
    originLabel: string;
    destinationLabel: string;
    zoneId: string;
    routeGeometry: LatLng[];
  } | null>(null);
  const [reportSegmentId, setReportSegmentId] = useState<string | null>(null);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Sync optional Large text scale on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (textScale === 'large') {
      root.classList.add('text-scale-large');
    } else {
      root.classList.remove('text-scale-large');
    }
    try {
      window.localStorage.setItem('nightwalk_text_scale', textScale);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [textScale]);

  // Listen for Tier 1 & Tier 2 Google Maps Demo Key quota alerts
  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const refreshGraphAndNotices = useCallback(async () => {
    try {
      const res = await api.getGraph();
      setGraph(res.graph);
      setActiveNotices(res.activeNotices);
      setConditionRevision(res.graph.conditionRevision);
    } catch {
      // Keep last known graph state on transient network hiccup
    }
  }, []);

  useEffect(() => {
    void refreshGraphAndNotices();
  }, [refreshGraphAndNotices]);

  const handleSwitchPersona = useCallback(async (personaId: string) => {
    if (personaId === 'anonymous') {
      setSession(ANONYMOUS_SESSION);
      return;
    }
    setSessionBusy(true);
    try {
      const res = await api.createSession(personaId);
      setSession({
        token: res.token,
        memberId: res.principal.memberId,
        displayLabel: res.principal.displayLabel,
        role: res.principal.role,
        personaId,
      });
    } finally {
      setSessionBusy(false);
    }
  }, []);

  const handleOpenRideWithContext = useCallback(
    (pickup: PickupPoint | null, destinationLabel: string, destinationPos: LatLng | null) => {
      setRideContext({ pickup, destinationLabel, destinationPos });
      setActiveTab('ride');
    },
    [],
  );

  const handleStartSafeWalk = useCallback(
    (ctx: {
      originLabel: string;
      destinationLabel: string;
      zoneId: string;
      routeGeometry: LatLng[];
    }) => {
      setSafeWalkContext(ctx);
      setActiveTab('safewalk');
    },
    [],
  );

  const handleOpenReportForSegment = useCallback((segmentId: string) => {
    setReportSegmentId(segmentId);
    setActiveTab('report');
  }, []);

  const desktopNavItems: Array<{ id: TabId; label: string; icon: typeof Compass }> = [
    { id: 'plan', label: 'Plan', icon: Compass },
    { id: 'safewalk', label: 'SafeWalk', icon: Radio },
    { id: 'response', label: 'Response', icon: Store },
    { id: 'ride', label: 'Ride', icon: Car },
    { id: 'report', label: 'Report', icon: Flag },
    { id: 'moderate', label: 'Review', icon: ShieldCheck },
  ];

  const mobileNavItems: Array<{ id: TabId; label: string; icon: typeof Compass }> = [
    { id: 'plan', label: 'Plan', icon: Compass },
    { id: 'safewalk', label: 'SafeWalk', icon: Radio },
    { id: 'response', label: 'Response', icon: Store },
    { id: 'report', label: 'Report', icon: Flag },
    { id: 'help', label: 'Help', icon: PhoneCall },
  ];

  const appShell = (
    <div id="nightwalk" className="min-h-screen flex flex-col bg-[#F6F7F5] text-slate-900 dark:bg-[#0C0F14] dark:text-slate-100">
      {/* Mandatory Case A Google Maps Demo Key Quota Warning Banner */}
      {quotaExceeded && (
        <div
          role="alert"
          className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-15 bg-[#F6F7F5]/92 dark:bg-[#0C0F14]/92 backdrop-blur-md border-b border-slate-200/80 dark:border-white/[0.08]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('plan')}
            className="font-display text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
          >
            <svg viewBox="0 0 40 40" width="36" height="36" fill="none" aria-hidden="true">
              <path fill="currentColor" d="M33 24A16 16 0 0 1 15 4a16 16 0 1 0 18 20Z"/>
              <path stroke="currentColor" strokeWidth="3" strokeLinecap="round" d="M20 16h7a3 3 0 0 0 0-6h-3"/>
              <circle cx="21" cy="10" r="3" fill="currentColor"/>
            </svg>
            NightWalk
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {desktopNavItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    active
                      ? 'border-amber-500 text-slate-950 dark:text-slate-50'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
                  }`}
                >
                  <item.icon size={17} aria-hidden="true" /> {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('help')}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-950 dark:bg-amber-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
            >
              <PhoneCall size={17} aria-hidden="true" /> Help
            </button>
            <details id="preferences" onKeyDown={event => {
              if (event.key === 'Escape') {
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }
            }} onBlur={event => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}>
              <summary aria-label="Account and display settings"><Settings2 size={21} /></summary>
              <div
          aria-label="Workspace controls"
          className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-white/[0.07] text-xs"
        >
          <div className="flex items-center gap-2">
            <label
              htmlFor="persona-switcher"
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap"
            >
              <UserCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              Account
            </label>
            <select
              id="persona-switcher"
              disabled={sessionBusy}
              value={session.personaId}
              onChange={(e) => void handleSwitchPersona(e.target.value)}
              className="min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg bg-white dark:bg-[#131820] border border-slate-200 dark:border-white/[0.1] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <option value="anonymous">Anonymous Browsing</option>
              <option value="student-a">Student A (Pilot Reviewer)</option>
              <option value="student-b">Student B (Commuter)</option>
              <option value="moderator-1">Moderator 1 (Lead Reviewer)</option>
              <option value="moderator-2">Moderator 2 (Backup Rota)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); setActiveTab('ride'); }}
              className="md:hidden min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131820] text-slate-700 dark:text-slate-200"
            >
              Ride
            </button>
            <button
              type="button"
              onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); setActiveTab('moderate'); }}
              className="md:hidden min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131820] text-slate-700 dark:text-slate-200"
            >
              Moderate
            </button>

            <button
              type="button"
              onClick={() => setTextScale((prev) => (prev === 'standard' ? 'large' : 'standard'))}
              aria-label={textScale === 'large' ? 'Switch to standard text size' : 'Switch to larger text size'}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131820] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B222D] transition-colors whitespace-nowrap"
            >
              <span className="font-display font-bold text-amber-600 dark:text-amber-400">Aa</span>
              {textScale === 'large' ? 'Large text' : 'Text size'}
            </button>

            <button
              type="button"
              onClick={() => setTextOnlyMode((prev) => !prev)}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131820] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B222D] transition-colors whitespace-nowrap"
            >
              {textOnlyMode ? (
                <>
                  <MapIcon className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  Map view
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  Text-only
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Switch to daylight mode' : 'Switch to night mode'}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131820] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B222D] transition-colors whitespace-nowrap"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  Daylight
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
                  Night mode
                </>
              )}
            </button>
          </div>
        </div>
            </details>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 pb-24 md:pb-10 space-y-5">
        {/* Active Module Screen */}
        {activeTab === 'plan' && (
          <PlannerView
            graph={graph}
            activeNotices={activeNotices}
            conditionRevision={conditionRevision}
            theme={theme}
            hasMapsApiKey={Boolean(MAPS_API_KEY)}
            textOnlyMode={textOnlyMode}
            onToggleTextOnly={() => setTextOnlyMode((prev) => !prev)}
            onOpenRideWithContext={handleOpenRideWithContext}
            onStartSafeWalk={handleStartSafeWalk}
            onOpenReportForSegment={handleOpenReportForSegment}
            onOpenHelp={() => setActiveTab('help')}
            onConditionsUpdated={refreshGraphAndNotices}
          />
        )}

        {activeTab === 'safewalk' && (
          <SafeWalkView
            graph={graph}
            session={session}
            initialContext={safeWalkContext}
            onOpenMarketplace={() => setActiveTab('response')}
            onOpenHelp={() => setActiveTab('help')}
            onConditionsUpdated={refreshGraphAndNotices}
          />
        )}

        {activeTab === 'response' && (
          <ResponseMarketplaceView
            graph={graph}
            session={session}
            onOpenSafeWalk={() => setActiveTab('safewalk')}
            onOpenHelp={() => setActiveTab('help')}
          />
        )}

        {activeTab === 'ride' && (
          <RideHandoffView
            graph={graph}
            initialPickup={rideContext.pickup}
            initialDestinationLabel={rideContext.destinationLabel}
            initialDestinationPos={rideContext.destinationPos}
            authToken={session.token}
            onOpenHelp={() => setActiveTab('help')}
          />
        )}

        {activeTab === 'report' && (
          <ReportConditionView
            graph={graph}
            session={session}
            initialSegmentId={reportSegmentId}
            onSwitchPersona={handleSwitchPersona}
            onOpenHelp={() => setActiveTab('help')}
            onConditionsUpdated={refreshGraphAndNotices}
          />
        )}

        {activeTab === 'moderate' && (
          <ModerationQueueView
            session={session}
            onSwitchPersona={handleSwitchPersona}
            onConditionsUpdated={refreshGraphAndNotices}
          />
        )}

        {activeTab === 'help' && <HelpDirectoryView />}
      </main>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (Aggregate sticky height <= 15% of 844px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#F6F7F5]/95 dark:bg-[#0C0F14]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-5 items-center"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  if (!MAPS_API_KEY) {
    return appShell;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'routes', 'marker']}
      region="IN"
      language="en"
    >
      {appShell}
    </APIProvider>
  );
}
