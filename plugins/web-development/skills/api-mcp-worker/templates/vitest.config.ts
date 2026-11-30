import { defineConfig } from 'vitest/config';

// Plain Node unit tests for the pure modules (src/format.ts) and the API error mapping
// (src/api.ts, with global fetch stubbed). No @cloudflare/vitest-pool-workers: it pins its own
// Vitest, and these modules have no Worker-runtime dependencies. The tool wiring in index.ts is
// covered by scripts/smoke.sh against `wrangler dev` or the deployed Worker.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.spec.ts'],
  },
});
