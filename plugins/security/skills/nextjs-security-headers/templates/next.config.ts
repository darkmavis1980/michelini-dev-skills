import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';

// Hosts that serve uploaded or CMS images, and why. Next bakes headers() into the build, so a change
// here needs a new build. An image from any other host is blocked.
const imageHosts: string[] = [
  // 'https://files.example.com', // uploads
];

const contentSecurityPolicy = [
  "default-src 'self'",
  // 'unsafe-inline': Next puts inline scripts in every page. The strict alternative, a nonce per
  // request, makes every page render dynamically (no SSG/ISR). 'unsafe-eval' is for dev only.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  ["img-src 'self' data:", ...imageHosts].join(' '),
  "font-src 'self'",
  `connect-src 'self'${isDev ? ' ws:' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  // Older browsers that ignore frame-ancestors.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Add includeSubDomains only if every subdomain serves HTTPS.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    // Not /api: that backend sends its own headers, and two CSP headers would both apply.
    // If /api is Next's own route handlers, use '/(.*)'.
    return [{ source: '/((?!api/).*)', headers: securityHeaders }];
  },
};

export default nextConfig;
