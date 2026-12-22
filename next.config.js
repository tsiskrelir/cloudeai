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
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
