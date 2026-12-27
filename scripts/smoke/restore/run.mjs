// Run from the repo root on macOS with Node 24 and a populated Cargo cache.
// Build a private host. No normal startup, single-instance redirect, sync, keychain or dev library.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import config from '../../../vite.config.ts'

assert.equal(process.platform, 'darwin')
const dir = mkdtempSync(join(tmpdir(), 'devot-restore-'))
const cwd = join(dir, 'src-tauri')
const read = (file) => readFileSync(join(cwd, file), 'utf8')
const write = (file, text) => writeFileSync(join(cwd, file), text)
function prepare() {
  copyFileSync('package.json', join(dir, 'package.json'))
  cpSync('design/icons', join(dir, 'design/icons'), { recursive: true })
  execFileSync('rsync', [
    '-a',
    '--exclude=/target',
    '--exclude=/gen',
    '--exclude=/apple',
    '--exclude=/macos',
    'src-tauri/',
    cwd + '/',
  ])
  const app = JSON.parse(read('tauri.conf.json'))
  delete app.build.devUrl
  app.identifier = 'local.devot.smoke.restore'
  app.productName = 'RestoreSmoke'
  write('tauri.conf.json', JSON.stringify(app))
  const caps = JSON.parse(read('capabilities/main.json'))
  caps.permissions.push('allow-smoke-step')
  write('capabilities/main.json', JSON.stringify(caps))
  write(
    'build_commands.rs',
    read('build_commands.rs').replace('"symbol_png",', '"symbol_png", "smoke_step",'),
  )
  appendFileSync(join(cwd, 'src/lib.rs'), readFileSync('scripts/smoke/restore/host.rs'))
  write('src/main.rs', 'fn main() { devot_lib::smoke_restore() }')
}

function verify() {
  const backups = join(cwd, 'fixture/backups')
  const safety = readdirSync(backups).filter((name) => name.endsWith('-before-restore.sqlite'))
  assert.equal(safety.length, 1)
  const query = (file) =>
    execFileSync(
      'sqlite3',
      [
        '-readonly',
        file,
        "pragma integrity_check; select count(*), count(*) filter (where body_md='fixture') from notes;",
      ],
      { encoding: 'utf8' },
    ).trim()
  assert.equal(query(join(backups, safety[0])), 'ok\n1|1')
  assert.equal(query(join(cwd, 'fixture/devot.sqlite')), 'ok\n0|0')
  console.log('Restore, safety snapshot and lock checks passed.')
}

try {
  prepare()
  await build({
    configFile: false,
    root: 'scripts/smoke/restore',
    define: { DEVOT_UI_TEST: 'false', DEVOT_SPIKES: 'false' },
    resolve: config.resolve,
    worker: config.worker,
    build: { target: 'es2023', outDir: join(dir, 'dist') },
  })
  execFileSync(
    'cargo',
    ['run', '--offline', '--locked', '--jobs', '4', '--target-dir', join(dir, 'target')],
    { cwd, stdio: 'inherit' },
  )
  verify()
} finally {
  rmSync(dir, { recursive: true, force: true })
}
