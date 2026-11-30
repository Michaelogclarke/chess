// Neon Realtime in the browser: subscribe to a sealed live SQL query and keep
// it renewed. Bundled by `npm run build` into public/build/live.js.
import { createRealtimeClient, nodePostgresParsers } from '@neon/realtime/client';

let realtime = null;
const RENEW_EARLY_MS = 10_000; // same timing as Neon's own bindings
const RETRY_MS = 1_000;

// fetchSealed() asks our server for a fresh sealed query. onRows gets the full
// row list after every change; onStatus gets 'connecting' | 'live' | 'stale' | 'error' | 'closed'.
export async function subscribeLive({ url, fetchSealed, onRows, onStatus }) {
  realtime ||= createRealtimeClient({ url, parsers: { ...nodePostgresParsers } });
  let sealed = await fetchSealed();
  const sub = realtime.subscribe(sealed);
  sub.onChange((snap) => { if (snap.data) onRows(snap.data); });
  sub.onStateChange((state) => onStatus?.(state.status, state.error));

  let timer;
  let stopped = false;
  const schedule = (delay) => { clearTimeout(timer); if (!stopped) timer = setTimeout(renew, delay); };
  async function renew() {
    try {
      sealed = await fetchSealed();
    } catch {
      return schedule(RETRY_MS);
    }
    try {
      await sub.renew(sealed);
      schedule(Math.max(0, sealed.expiresAt - Date.now() - RENEW_EARLY_MS));
    } catch {
      stopped = true; // renewal failed for good; the page shows the error status
    }
  }
  schedule(Math.max(0, sealed.expiresAt - Date.now() - RENEW_EARLY_MS));

  return () => { stopped = true; clearTimeout(timer); sub.unsubscribe(); };
}
