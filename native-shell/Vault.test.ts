import { expect, test } from 'nsh/test'
import { start } from './vault'

test('version, source and grant must match on every local read', async () => {
  const vault = await start({ read: async () => null, write: async () => {} })
  const request = { version: 1, source: 'Atlas', revision: 1 }
  const read = vault.connect()
  expect(read(request)).toBe(null)
  vault.allow('Atlas')
  const allowed = vault.connect()
  expect(read(request)).toBe(null)
  expect(allowed({ ...request, version: 2 })).toBe(null)
  expect(allowed({ ...request, source: 'Orbit' })).toBe(null)
  expect(allowed(request)?.excerpt).toBe('Observe the evening sky.')
  vault.revoke()
  expect(allowed(request)).toBe(null)
  vault.allow('Atlas')
  expect(allowed(request)).toBe(null)
  const current = vault.connect()
  await vault.save('Atlas', 1, '# Atlas\nChanged')
  expect(current(request)).toBe(null)
  expect(current({ ...request, revision: 2 })).toBe(null)
  expect(await vault.save('Atlas', 1, 'stale')).toBe(false)
  expect(vault.note('Atlas').body).toBe('# Atlas\nChanged')
})

test('failed persistence closes access and retains the last committed revision', async () => {
  const vault = await start({
    read: async () => null,
    write: async () => {
      throw Error('disk')
    },
  })
  vault.allow('Orbit')
  const port = vault.connect()
  expect(await vault.save('Orbit', 1, 'lost')).toBe(false)
  expect(vault.note('Orbit').revision).toBe(1)
  expect(port({ version: 1, source: 'Orbit', revision: 1 })).toBe(null)
})

test('no stale preview or second writer during a pending commit', async () => {
  let finish = () => {}
  const held = new Promise<void>((resolve) => {
    finish = resolve
  })
  const vault = await start({ read: async () => null, write: () => held })
  vault.allow('Atlas')
  const read = vault.connect()
  const request = { version: 1, source: 'Atlas', revision: 1 }
  const result = read(request)!
  result.excerpt = 'poison'
  expect(read(request)?.excerpt).toBe('Observe the evening sky.')
  const pending = vault.save('Atlas', 1, 'new')
  expect(read(request)).toBe(null)
  vault.allow('Atlas')
  expect(vault.connect()(request)).toBe(null)
  expect(await vault.save('Atlas', 1, 'racing')).toBe(false)
  finish()
  expect(await pending).toBe(true)
  expect(vault.note('Atlas').body).toBe('new')
})
