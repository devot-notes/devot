import { defineConfig } from 'vitest/config'
export default defineConfig({
  define: { DEVOT_SPIKES: 'false' },
  test: { environment: 'node', include: ['experiments/notes-qa/reading.test.mjs'] },
})
