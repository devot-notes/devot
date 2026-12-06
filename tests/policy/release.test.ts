import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { appVersion } from '../../scripts/release/ui'

const read = (path: string) => readFileSync(path, 'utf8')

it("names the release from one version, Cargo.toml's", () => {
  const version = appVersion('.')
  expect(version).toMatch(/^\d+\.\d+\.\d+/)
  // The iPhone build reads its version only from tauri.conf.json (1.0.0 without it), so it points at package.json.
  expect(JSON.parse(read('src-tauri/tauri.conf.json'))).toHaveProperty('version', '../package.json')
  expect((JSON.parse(read('package.json')) as { version: string }).version).toBe(version)
})
