import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'
import base from '../../playwright.config'

// Keep the timing probe out of the ordinary spec shards and reuse their build and WebKit setup.
const root = resolve(import.meta.dirname, '../..')
const servers = base.webServer
const webkit = base.projects?.find((project) => project.name === 'webkit')
if (!webkit || !Array.isArray(servers)) throw new Error('Use the WebKit UI test project')
export default defineConfig({
  ...base,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  testDir: '.',
  outputDir: resolve(root, 'test-results/glass'),
  projects: [{ ...webkit, testDir: '.', testMatch: '**/glass-timing.bench.ts' }],
  webServer: servers.map((server) => ({ ...server, cwd: root })),
})
