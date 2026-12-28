/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Bundle jsdom instead of loading it from node_modules at runtime. jsdom 27+
  // depends on ES-module-only packages (e.g. @exodus/bytes), and Vercel runs
  // functions with require(esm) disabled, so an external jsdom fails with
  // ERR_REQUIRE_ESM. Bundled, the ESM/CommonJS mix is resolved at build time.
  // scripts/check-build.mjs (CI) verifies the build under Vercel's conditions.
  transpilePackages: ['jsdom'],
  // puppeteer-core and @sparticuz/chromium stay external (Next's default) and
  // are loaded with import(). Chromium's compressed binary is read from disk at
  // runtime, so file tracing has to be told to ship it with the render function.
  outputFileTracingIncludes: {
    '/api/render': ['./node_modules/@sparticuz/chromium/bin/**'],
    '/api/crawl/sample': ['./node_modules/@sparticuz/chromium/bin/**', './node_modules/axe-core/axe.min.js'],
    // Project reports as PDF (lib/report/pdf.ts).
    '/api/projects/*/report': ['./node_modules/@sparticuz/chromium/bin/**'],
  },
  // axe.source is the text of axe-core's own function; bundling would minify it
  // and break the copy injected into the page.
  serverExternalPackages: ['axe-core'],
  async headers() {
    return [
      // CSP only applies to documents and workers, so this header leaves
      // ordinary scripts alone and locks down the custom-extraction worker
      // (lib/crawl/jsWorker.ts): no connections, no nested scripts from elsewhere.
      {
        source: '/_next/static/:path*',
        headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; script-src 'self' 'unsafe-eval'" }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
