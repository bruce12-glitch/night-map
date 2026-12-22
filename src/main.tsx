import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Tier 1 Google Maps Platform Quota Defense (Demo Key): catch auth/billing & tile quota limits early
if (typeof window !== 'undefined') {
  const triggerGmpFallback = () => {
    const w = window as unknown as { __gmpQuotaExceeded?: boolean };
    if (w.__gmpQuotaExceeded) return;
    w.__gmpQuotaExceeded = true;
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = triggerGmpFallback;
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    origConsoleError.apply(console, args);
    const msg = args.map((a) => String(a)).join(' ');
    if (
      msg.includes('OverQuotaMapError') ||
      msg.includes('QuotaExceededError') ||
      msg.includes('BillingNotEnabledMapError') ||
      msg.includes('You must enable Billing') ||
      msg.includes('ApiNotActivatedMapError') ||
      msg.includes('InvalidKeyMapError') ||
      msg.includes('RefererNotAllowedMapError')
    ) {
      triggerGmpFallback();
    }
  };
}

// Ignore uncaught errors originating purely from third-party browser extensions
window.addEventListener(
  'error',
  (event) => {
    const src = event.filename ?? '';
    const stack = event.error instanceof Error ? (event.error.stack ?? '') : '';
    if (
      src.startsWith('chrome-extension://') ||
      src.startsWith('moz-extension://') ||
      stack.includes('chrome-extension://') ||
      stack.includes('moz-extension://')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

// Recover automatically once when a new deploy replaces hashed lazy chunks
window.addEventListener('vite:preloadError', (event) => {
  try {
    const key = 'nightwalk_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) ?? '0');
    if (Number.isFinite(last) && Date.now() - last < 15_000) {
      return;
    }
    sessionStorage.setItem(key, String(Date.now()));
    event.preventDefault();
    window.location.reload();
  } catch {
    // Allow ErrorBoundary to render if storage or reload fails
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
