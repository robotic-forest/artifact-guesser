/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Lets test shards run side by side without sharing a build folder
  distDir: process.env.NEXT_DIST_DIR || '.next',
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        // Protocodex embeds the game in a frame (?xframe=1); nobody else may.
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self' https://protocodex.com https://*.protocodex.com https://ptcx.is https://*.ptcx.is http://localhost:*; object-src 'none'; base-uri 'self'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      ],
    }]
  },
  compiler: {
    emotion: true,
  },
  // Pin the workspace root to this dir — without this, Turbopack picks the
  // parent (ag/) because of a stray package-lock.json, and module resolution
  // misses anything we install here (e.g. file: deps).
  turbopack: {
    root: __dirname,
  },
}

module.exports = nextConfig
