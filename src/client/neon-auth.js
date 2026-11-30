// Browser side of Neon Auth (Managed Better Auth). Signs in with Neon Auth,
// then trades the short-lived JWT for this app's session cookie.
// Bundled by `npm run build` into public/build/neon-auth.js.
import { createAuthClient } from '@neon/auth';

let clientPromise = null;
function client() {
  clientPromise ||= fetch('/api/config')
    .then((r) => r.json())
    .then((c) => {
      if (!c.authUrl) throw new Error('Accounts are not enabled on this server.');
      return createAuthClient(c.authUrl);
    });
  return clientPromise;
}

const fail = (error, fallback) => new Error(error?.message || error?.statusText || fallback);

// Turn the Neon Auth session into an app session. `username` is only needed
// the first time this account is used here.
async function exchange(username) {
  const auth = await client();
  const { data, error } = await auth.token();
  if (error || !data?.token) throw fail(error, 'Could not finish signing in.');
  const res = await fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.token}` },
    body: JSON.stringify({ username }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'Sign-in failed.'), { needsUsername: !!body.needsUsername });
  return body.user;
}

export async function signUp({ email, password, username }) {
  const auth = await client();
  const { error } = await auth.signUp.email({ email, password, name: username });
  if (error) throw fail(error, 'Could not create the account.');
  return exchange(username);
}

export async function signIn({ email, password }) {
  const auth = await client();
  const { error } = await auth.signIn.email({ email, password });
  if (error) throw fail(error, 'Wrong email or password.');
  return exchange();
}

// After a sign-in that needs a username (first visit with this account).
export const chooseUsername = (username) => exchange(username);

export async function signOut() {
  try { await (await client()).signOut(); } catch { /* app session is cleared separately */ }
}
