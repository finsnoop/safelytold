/* SafelyTold mark: a shield (protection) holding a speech bubble (being
 * heard) with a check (resolution). One source for favicons, headers and the
 * Keycloak login theme (infrastructure/keycloak/.../img/safelytold.svg). */
const SHIELD = 'M20 3.2 33.4 8v10.9c0 8.5-5.5 14.8-13.4 18-7.9-3.2-13.4-9.5-13.4-18V8Z';
const BUBBLE = 'M14.6 12.2h10.8a3 3 0 0 1 3 3v5.9a3 3 0 0 1-3 3h-5.8l-4.6 3.5v-3.5h-.4a3 3 0 0 1-3-3v-5.9a3 3 0 0 1 3-3Z';
const CHECK = 'm16.5 18.2 2.4 2.4 4.9-4.9';

export const BRAND_GRADIENT = { from: '#13808F', to: '#4B3FC2' } as const;

export const brandMarkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="st" x1="8" y1="3" x2="33" y2="37" gradientUnits="userSpaceOnUse"><stop stop-color="${BRAND_GRADIENT.from}"/><stop offset="1" stop-color="${BRAND_GRADIENT.to}"/></linearGradient></defs><path d="${SHIELD}" fill="url(#st)"/><path d="${BUBBLE}" fill="#fff"/><path d="${CHECK}" fill="none" stroke="#2B5BA6" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const brandIcon = `data:image/svg+xml,${encodeURIComponent(brandMarkSvg)}`;
