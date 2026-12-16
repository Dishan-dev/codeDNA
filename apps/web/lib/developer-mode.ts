/**
 * Developer mode: while CodeDNA is being built, visitors see the landing page only. Every other
 * page shows the "being built" screen, and the API refuses politely. Decided at build time in
 * next.config.mjs (only when a build sets CODEDNA_DEVELOPER_MODE=on).
 */
export const developerModeOn = () => process.env.CODEDNA_DEVELOPER_MODE_ACTIVE === '1';
export const hostedTestingInDevelopment = () => process.env.CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE === '1';
export const HOSTED_TESTING_DEVELOPMENT_MESSAGE = 'Hosted browser testing is in development.';

export const DEVELOPER_MODE_PATH = '/developer-mode';
export const DEVELOPER_MODE_MESSAGE = 'CodeDNA is in developer mode while it’s being built. The full app opens soon.';

/** Public help and privacy information stay available even while the app is closed. */
export function isOpenPath(pathname: string): boolean {
  if (['/', '/docs', '/privacy', DEVELOPER_MODE_PATH].includes(pathname)) return true;
  if (pathname.startsWith('/_next/')) return true;
  // Static files the landing page uses: icons, fonts, the starter list.
  if (/^\/(?:icon|apple-icon|favicon)/.test(pathname)) return true;
  return /^\/[^?]*\.[a-z0-9]{2,5}$/i.test(pathname) && !pathname.startsWith('/api/');
}
