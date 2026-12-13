import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Suppress uncaught errors injected strictly by third-party browser extensions
// (e.g., extensions attempting to overwrite a getter-only window.fetch in sandboxed iframes).
window.addEventListener(
  'error',
  (event) => {
    const src = event.filename || '';
    const stack =
      event.error instanceof Error && typeof event.error.stack === 'string'
        ? event.error.stack
        : '';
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

// Tier 1 Google Maps Platform Demo Key quota & auth failure defense
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
