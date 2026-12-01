/** True in the sample-data demo build (npm run build:demo). */
export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

/** False when the deployment has new sign-ups turned off (VITE_SIGNUPS=off). */
export const SIGNUPS_OPEN = import.meta.env.VITE_SIGNUPS !== 'off';

/** The sample account's sign-in, pre-filled on the demo's sign-in page. */
export const DEMO_LOGIN = { email: 'owner@brightline.example', password: 'demo-password' };
