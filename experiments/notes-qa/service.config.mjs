import { defineConfig } from 'vitest/config'

// Keep the synthetic CLI-only replay outside normal test discovery.
export default defineConfig({
  define: { DEVOT_SPIKES: 'false' },
  test: {
    setupFiles: ['tests/support/temp-dirs.setup.ts'],
    environment: 'node',
    include: [
      'experiments/notes-qa/service.test.mjs',
      ...(process.env.DEVOT_SHELF_CONTROL ? ['experiments/notes-qa/shelf.test.mjs'] : []),
    ],
  },
})
