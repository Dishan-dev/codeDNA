import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/**
 * `next dev` and `next build` write to different folders, so building never breaks a running
 * dev server. CODEDNA_DIST_DIR overrides both (used for verification builds).
 */
/**
 * Developer mode: visitors see only the landing page, for a site that isn't open yet. The app is
 * live, so it is off unless CODEDNA_DEVELOPER_MODE=on is set for a build. Never on for `next dev`,
 * so the app stays usable while you work on it.
 */
function developerMode(phase) {
  return phase !== PHASE_DEVELOPMENT_SERVER && process.env.CODEDNA_DEVELOPER_MODE?.trim().toLowerCase() === 'on';
}

function hostedTestingInDevelopment(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER) return false;
  const setting = process.env.CODEDNA_HOSTED_TESTING_DEVELOPMENT?.trim().toLowerCase();
  return setting === 'on' || (setting !== 'off' && process.env.VERCEL_ENV === 'production');
}

export default function config(phase) {
  return {
    // Fixed at build time, so the edge middleware and the pages agree.
    env: {
      CODEDNA_DEVELOPER_MODE_ACTIVE: developerMode(phase) ? '1' : '0',
      CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE: hostedTestingInDevelopment(phase) ? '1' : '0',
    },
    distDir: process.env.CODEDNA_DIST_DIR || (phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next'),
    outputFileTracingIncludes: { '/api/ai/*': ['./public/starters/*.json'] },
    reactStrictMode: true,
    poweredByHeader: false,
    // Pages merged into Home keep working for links people already shared.
    async redirects() {
      return [
        { source: '/r/:repo/overview', destination: '/r/:repo', permanent: false },
        { source: '/r/:repo/features', destination: '/r/:repo', permanent: false },
        // The app map is Home now: the whole app drawn as a transit map.
        { source: '/r/:repo/map', destination: '/r/:repo', permanent: false },
        // Removed: requirements upload and the skill map.
        { source: '/r/:repo/requirements', destination: '/r/:repo', permanent: false },
        { source: '/r/:repo/skills', destination: '/r/:repo', permanent: false },
        { source: '/r/:repo/more/:page(learn|qa|quality|map|code|glossary|developer)', destination: '/r/:repo/:page', permanent: false },
      ];
    },
    // Server-only engine packages run as plain Node modules: the analysis worker is a separate
    // file that bundling would break, and the TypeScript compiler is too big to bundle.
    serverExternalPackages: ['@codedna/core', '@codedna/github', '@codedna/node', 'playwright-core', 'typescript'],
    // pnpm links workspace packages from outside node_modules, which Next would otherwise bundle
    // anyway; load them from disk with native import(). Vercel disables require(ESM), even on
    // recent Node versions, so CommonJS externals crash these routes before a handler can run.
    webpack(webpackConfig, { isServer }) {
      if (isServer) {
        const externals = Array.isArray(webpackConfig.externals) ? webpackConfig.externals : [webpackConfig.externals].filter(Boolean);
        webpackConfig.externals = [
          ...externals,
          ({ request }, callback) => (request && /^@codedna\/(?:core|github|node)$/.test(request) ? callback(null, `import ${request}`) : callback()),
        ];
      }
      return webpackConfig;
    },
  };
}
