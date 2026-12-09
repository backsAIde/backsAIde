import { render } from 'preact';
import { nativeBridge } from './api.js';
import { App } from './app/App.js';
import { PairLanding } from './app/auth.js';
import { ApplyPage, ApplyStatusPage } from './app/apply.js';
import { InvitePage } from './app/probe.js';

/** Entry of the web UI (6.1): the app shell lives in app/, the work area in workspace/, the editor in engine/ (loaded on demand). */
const root = document.getElementById('app');
/** Public pages without sign-in (not in the app): pairing by QR code, and 7.5 the application to join and its status. */
function page() {
  if (nativeBridge()) return <App />;
  if (location.pathname === '/koppeln') return <PairLanding />;
  if (location.pathname === '/bewerben') return <ApplyPage />;
  if (location.pathname === '/bewerben-status') return <ApplyStatusPage />;
  if (location.pathname === '/einladung') return <InvitePage />;
  return <App />;
}
if (root) render(page(), root);
