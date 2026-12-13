import { ArrowUpRight } from 'lucide-react';

interface FeaturesShowcaseProps {
  activeNoticeCount: number;
  conditionRevision: number;
  onTryPotheriComparison: () => void;
  onTryGateClosureCheck: () => void;
  onOpenRide: () => void;
  onOpenReport: () => void;
  onOpenModerate: () => void;
  onOpenHelp: () => void;
  onToggleTextOnly: () => void;
}

export function FeaturesShowcase({
  activeNoticeCount,
  conditionRevision,
  onTryPotheriComparison,
  onTryGateClosureCheck,
  onOpenRide,
  onOpenReport,
  onOpenModerate,
  onOpenHelp,
  onToggleTextOnly,
}: FeaturesShowcaseProps) {
  return (
    <section
      id="features"
      aria-labelledby="features-heading"
      className="pt-10 md:pt-14 border-t border-zinc-200 dark:border-white/[0.08] space-y-8 scroll-mt-20"
    >
      {/* Editorial Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-2xl space-y-2.5">
          <p className="text-xs font-mono text-amber-700 dark:text-amber-400 tracking-wide">
            Pilot Capabilities · Chennai Pedestrian Network
          </p>
          <h2
            id="features-heading"
            className="font-display text-2xl sm:text-3xl lg:text-[2.15rem] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 leading-[1.15]"
          >
            Designed for clear, verifiable decisions after sunset
          </h2>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md leading-relaxed">
          Every route comparison, gate check, ride handoff, and moderated advisory is backed by deterministic rules so you see exact trade-offs instead of opaque safety scores.
        </p>
      </div>

      {/* Asymmetric 12-Column Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 01. Marquee Feature: Time-Aware Route Comparison (7 cols) */}
        <article className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] p-6 sm:p-7 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-display text-lg sm:text-xl font-semibold text-zinc-950 dark:text-zinc-50">
                01. Side-by-Side After-Dark Route Comparison
              </h3>
              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                {activeNoticeCount} live notices · Rev 1.{conditionRevision}
              </span>
            </div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
              Compare the fastest walking path against a bounded detour that avoids active lighting faults or footpath obstructions, with exact metres under advisory and unverified coverage shown upfront.
            </p>
          </div>

          {/* Crisp Architectural Route Schematic Visual */}
          <div
            aria-label="Schematic comparison between Walk A fastest path and Walk B detour avoiding lighting fault"
            className="rounded-xl bg-zinc-50 dark:bg-[#0B0C0F] border border-zinc-200/80 dark:border-white/[0.06] p-4 sm:p-5 space-y-4"
          >
            <svg
              viewBox="0 0 560 128"
              role="img"
              aria-label="Route comparison diagram showing Walk A passing a lighting fault versus Walk B taking a 3 minute detour"
              className="w-full h-auto block"
            >
              {/* Subtle coordinate grid hairlines */}
              <line x1="0" y1="32" x2="560" y2="32" stroke="currentColor" className="text-zinc-200 dark:text-white/[0.05]" strokeWidth="1" />
              <line x1="0" y1="96" x2="560" y2="96" stroke="currentColor" className="text-zinc-200 dark:text-white/[0.05]" strokeWidth="1" />

              {/* Walk B (Clear Detour Path - Lower Arc) */}
              <path
                d="M 46 64 C 135 112, 425 112, 514 64"
                fill="none"
                stroke="#10B981"
                strokeWidth="3"
                strokeDasharray="6 5"
                strokeLinecap="round"
              />
              {/* Walk A (Fastest Direct Path - Upper Arc with Advisory Segment) */}
              <path
                d="M 46 64 L 280 28"
                fill="none"
                stroke="#71717A"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M 280 28 L 514 64"
                fill="none"
                stroke="#F59E0B"
                strokeWidth="4"
                strokeLinecap="round"
              />

              {/* Origin Node S */}
              <circle cx="46" cy="64" r="13" fill="#18181B" stroke="#F59E0B" strokeWidth="2.5" />
              <text x="46" y="68" textAnchor="middle" fill="#FAFAFA" fontSize="11" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
                S
              </text>

              {/* Waypoint A + Advisory Marker */}
              <circle cx="280" cy="28" r="6" fill="#71717A" />
              <circle cx="398" cy="46" r="11" fill="#F59E0B" />
              <text x="398" y="50" textAnchor="middle" fill="#09090B" fontSize="12" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
                !
              </text>

              {/* Waypoint B (Gate B) */}
              <circle cx="280" cy="100" r="7" fill="#10B981" />

              {/* Destination Node D */}
              <circle cx="514" cy="64" r="13" fill="#10B981" />
              <text x="514" y="68" textAnchor="middle" fill="#052E16" fontSize="11" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
                D
              </text>

              {/* Minimal Data Labels */}
              <text x="398" y="22" textAnchor="middle" fill="#F59E0B" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                180 m lighting fault
              </text>
              <text x="280" y="121" textAnchor="middle" fill="#10B981" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                Gate B open until 20:15 IST · +3 min bypass
              </text>
            </svg>

            <div className="grid grid-cols-1 sm:grid-cols-2 sm:divide-x sm:divide-zinc-200/80 dark:sm:divide-white/[0.08] gap-y-2.5 sm:gap-y-0 pt-3.5 border-t border-zinc-200/80 dark:border-white/[0.06] text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between gap-2 sm:pr-4">
                <span className="text-zinc-900 dark:text-zinc-100 font-medium">Walk A · Direct</span>
                <span className="text-amber-700 dark:text-amber-400">9 min · 180 m</span>
              </div>
              <div className="flex items-center justify-between gap-2 sm:pl-4">
                <span className="text-zinc-900 dark:text-zinc-100 font-medium">Walk B · Bypass</span>
                <span className="text-emerald-700 dark:text-emerald-400">12 min · 0 m</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Potheri · Tambaram · Guindy–Adyar · Velachery–OMR + live Chennai Places
            </span>
            <button
              type="button"
              onClick={onTryPotheriComparison}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap"
            >
              Load Potheri S → D comparison
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* 02. Time-Expanded Gate Schedules (5 cols) */}
        <article className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] p-6 sm:p-7 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <h3 className="font-display text-lg sm:text-xl font-semibold text-zinc-950 dark:text-zinc-50">
              02. Arrival-Time Gate Evaluation
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Campus and station gates are evaluated at the exact minute you arrive in India Standard Time—never at departure—so closing shortcuts are excluded before you start walking.
            </p>
          </div>

          {/* Minimalist IST Gate Timeline */}
          <div className="rounded-xl bg-zinc-50 dark:bg-[#0B0C0F] border border-zinc-200/80 dark:border-white/[0.06] p-4 sm:p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-zinc-500 dark:text-zinc-400">Depart S · 20:00 IST</span>
                <span className="text-emerald-700 dark:text-emerald-400">Arrive Gate B · 20:07</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-200 dark:bg-white/[0.08] overflow-hidden flex">
                <div className="w-[46%] bg-amber-500" />
                <div className="w-[34%] bg-emerald-500/80" />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                <span>20:00</span>
                <span className="text-rose-600 dark:text-rose-400">20:05 closed test</span>
                <span>20:15 open</span>
              </div>
            </div>

            <div className="pt-3.5 border-t border-zinc-200/80 dark:border-white/[0.06] space-y-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              <p>
                <span className="font-mono text-zinc-900 dark:text-zinc-200">20:15 close</span> — Walk B stays eligible (+3 min detour).
              </p>
              <p>
                <span className="font-mono text-zinc-900 dark:text-zinc-200">20:05 close</span> — Walk B excluded with explicit arrival reason.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onTryGateClosureCheck}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap self-start"
          >
            Simulate 20:05 IST gate closure
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </article>

        {/* 03. Verified Pickup Bays & Ride Handoff (4 cols) */}
        <article className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              Uber HTTPS · Gated Ola · Manual Rapido
            </p>
            <h3 className="font-display text-lg font-semibold text-zinc-950 dark:text-zinc-50">
              03. Surveyed Pickup Bays &amp; Ride Handoff
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              When walking feels isolated or a gate closes, see the shortest walk to a lit auto/cab bay with safely encoded Tamil &amp; English endpoints and explicit provider disclaimers.
            </p>
          </div>
          <div className="pt-3 border-t border-zinc-200/80 dark:border-white/[0.06] flex items-center justify-between gap-2">
            <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              4 Chennai pickup bays
            </span>
            <button
              type="button"
              onClick={onOpenRide}
              className="inline-flex items-center gap-1 text-sm font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap"
            >
              Plan Ride
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* 04. Private Reports & Moderated Lifecycle (4 cols) */}
        <article className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              Private Receipts · RBAC · Audit Log
            </p>
            <h3 className="font-display text-lg font-semibold text-zinc-950 dark:text-zinc-50">
              04. Moderated Condition Lifecycle
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Student lighting or obstruction reports remain strictly private until verified by a moderator. Published notices carry expiry times, duplicate linking, and an immutable UTC audit log.
            </p>
          </div>
          <div className="pt-3 border-t border-zinc-200/80 dark:border-white/[0.06] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onOpenReport}
              className="inline-flex items-center gap-1 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:text-amber-700 dark:hover:text-amber-400 transition-colors whitespace-nowrap"
            >
              Report
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenModerate}
              className="inline-flex items-center gap-1 text-sm font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap"
            >
              Review Queue
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* 05. Accessible Text Mode & Verified Help (4 cols) */}
        <article className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2.5">
            <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              Low-Bandwidth · Tamil &amp; English · 112 / 181
            </p>
            <h3 className="font-display text-lg font-semibold text-zinc-950 dark:text-zinc-50">
              05. Text-Only Mode &amp; Direct Help Contacts
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Read step-by-step written itineraries with zero map tiles required, and reach India ERSS 112, Tamil Nadu Women Helpline 181, and campus support numbers in one tap.
            </p>
          </div>
          <div className="pt-3 border-t border-zinc-200/80 dark:border-white/[0.06] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onToggleTextOnly}
              className="inline-flex items-center gap-1 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:text-amber-700 dark:hover:text-amber-400 transition-colors whitespace-nowrap"
            >
              Text Itinerary
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenHelp}
              className="inline-flex items-center gap-1 text-sm font-medium text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap"
            >
              Help Directory
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </article>
      </div>
    </section>
  );
}
