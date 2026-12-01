/** True in the sample-data demo build (npm run build:demo). */
export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

/**
 * Whether new accounts can be created (the server's SIGNUPS setting). Fetched once;
 * null while loading.
 */
let signupsPromise: Promise<boolean> | null = null;
export function fetchSignupsOpen(): Promise<boolean> {
  if (IS_DEMO) return Promise.resolve(true);
  signupsPromise ??= fetch('/api/auth/v1/settings')
    .then((r) => (r.ok ? r.json() : { disable_signup: false }))
    .then((s: { disable_signup?: boolean }) => !s.disable_signup)
    .catch(() => true);
  return signupsPromise;
}

/** The sample account's sign-in, pre-filled on the demo's sign-in page. */
export const DEMO_LOGIN = { email: 'owner@brightline.example', password: 'demo-password' };
