import type { NextConfig } from "next";

if (process.env.NODE_ENV === "production" && !process.env.BACKEND_URL) {
  console.warn(
    "[next.config.ts] BACKEND_URL non défini en production. "
    + "Le proxy /backend-api sera injoignable depuis Vercel."
  );
}

const backendUrl = process.env.BACKEND_URL || "http://127.0.0.1:8000";

/** Hôtes autorisés pour HMR / assets dev (IP LAN, domaine tunnel Cloudflare, etc.). */
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  compress: true,
  reactStrictMode: true,

  allowedDevOrigins,

  compiler: {
    removeConsole: process.env.NODE_ENV === "production",
  },

  images: {
    formats: ["image/avif", "image/webp"],
  },

  experimental: {
    optimizePackageImports: ["lucide-react", "recharts"],
    // Calculs créance (historique multi-années) peuvent dépasser 30 s
    proxyTimeout: 120_000,
  },

  // Proxy API en dev/prod : fetch('/backend-api/stats') → FastAPI
  // Le header ngrok-skip-browser-warning est injecté via src/proxy.ts
  async rewrites() {
    return [
      {
        source: "/backend-api/:path*",
        destination: `${backendUrl}/:path*`,
      },
    ];
  },
};

// Security headers to apply globally
let apiOrigin = "";
try {
  const publicApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (publicApiUrl) {
    const origin = new URL(publicApiUrl).origin;
    apiOrigin = origin === "null" ? "" : origin;
  }
} catch {
  apiOrigin = "";
}

const cspValue = process.env.NODE_ENV === 'development'
  ? "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; connect-src 'self' https:; img-src 'self' data:; style-src 'self' 'unsafe-inline' fonts.googleapis.com; font-src 'self' fonts.gstatic.com; frame-ancestors 'none';"
  : `default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ""}; img-src 'self' data:; style-src 'self' 'unsafe-inline' fonts.googleapis.com; font-src 'self' fonts.gstatic.com; frame-ancestors 'none';`;

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=()' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  ...(process.env.NODE_ENV === 'production'
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }]
    : []),
  {
    key: 'Content-Security-Policy',
    value: cspValue,
  },
];

// Apply headers globally
nextConfig.headers = async () => {
  return [
    {
      source: '/(.*)',
      headers: securityHeaders,
    },
  ];
};

export default nextConfig;
