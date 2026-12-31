// NSH provides this keyed control flow intrinsic globally.
declare const Each: typeof globalThis.Each
import { mount, signal, Storage, Text, View } from 'nsh'
import { Editor } from 'nsh/base'
import { Window } from 'nsh/desktop'
import { pages, start, type Page } from './vault'

function Action(props: { label: string; run: () => void }) {
  return (
    <View
      role="button"
      onPress={() => props.run()}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 8,
        backgroundColor: '#dcebe5',
      }}
    >
      <Text style={{ color: '#16584b', fontWeight: 'bold' }}>{props.label}</Text>
    </View>
  )
}

function Workspace() {
  const vault = signal<Awaited<ReturnType<typeof start>> | null>(null)
  const page = signal<Page>('Atlas')
  const draft = signal('')
  const revision = signal(1)
  const dirty = signal(false)
  const busy = signal(false)
  const status = signal('Opening vault')
  const preview = signal<string | null>(null)
  const linked = () => pages.filter((p) => p !== page() && draft().includes('[[' + p + ']]'))
  function clear() {
    vault()?.revoke()
    preview.set(null)
  }
  function show(p: Page) {
    if (busy() || dirty()) return
    clear()
    const note = vault()!.note(p)
    draft.set(note.body)
    revision.set(note.revision)
    page.set(p)
    status.set('On this device')
  }
  void start({
    read: () => Storage.getItem('vault.v1'),
    write: (value) => Storage.setItem('vault.v1', value),
  })
    .then((v) => {
      vault.set(v)
      show('Atlas')
    })
    .catch(() => status.set('Vault unavailable'))
  async function save() {
    if (busy() || !dirty()) return
    clear()
    busy.set(true)
    const saved = await vault()!.save(page(), revision(), draft())
    busy.set(false)
    if (!saved) {
      status.set('Save failed. Reopen before retrying.')
      return
    }
    revision.set(revision() + 1)
    dirty.set(false)
    status.set('On this device')
  }
  function allow() {
    if (dirty() || busy()) return
    const v = vault()!
    v.allow(page())
    const result = v.connect()({ version: 1, source: page(), revision: revision() })
    if (!result) {
      clear()
      status.set('No excerpt available')
      return
    }
    preview.set(
      result.source + ' · v' + result.revision + ' · line ' + result.line + '   ' + result.excerpt,
    )
  }
  return (
    <View style={{ flex: 1, backgroundColor: '#f6f8f7', padding: 24, gap: 14 }}>
      <Text style={{ color: '#316859', fontWeight: 'bold' }}>DEVOT / LOCAL LAB</Text>
      <Text style={{ color: '#52625d' }}>
        Synthetic notes only · Unencrypted sandbox · No remote inference
      </Text>
      <Text style={{ color: '#52625d' }}>{status()}</Text>
      {vault() && (
        <View style={{ flex: 1, gap: 12 }}>
          <Text style={{ color: '#163e36', fontSize: 24, fontWeight: 'bold' }}>
            {page() + ' · v' + revision()}
          </Text>
          <View style={{ flex: 1, borderRadius: 10, padding: 10, backgroundColor: '#ffffff' }}>
            <Each of={[page()]} key={(p) => p}>
              {(current) => (
                <Editor
                  testID="source"
                  language="markdown"
                  softWrap
                  readOnly={busy()}
                  value={draft()}
                  onChange={({ value }) => {
                    if (current() !== page() || value === draft() || busy()) return
                    clear()
                    draft.set(value)
                    dirty.set(value !== vault()!.note(page()).body)
                    status.set(dirty() ? 'Unsaved changes' : 'On this device')
                  }}
                  class="flex-1"
                />
              )}
            </Each>
          </View>
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {dirty() ? (
              <Action label={busy() ? 'Saving' : 'Save revision'} run={() => void save()} />
            ) : (
              <Each of={linked()}>
                {(p) => <Action label={'Open ' + p()} run={() => show(p())} />}
              </Each>
            )}
            {!dirty() && linked().length === 0 && (
              <Action label="Other note" run={() => show(page() === 'Atlas' ? 'Orbit' : 'Atlas')} />
            )}
            {!dirty() && (
              <Action
                label={preview() === null ? 'Allow local preview' : 'Revoke access'}
                run={() => (preview() === null ? allow() : clear())}
              />
            )}
          </View>
          <Text style={{ color: '#285b50' }}>
            {preview() ?? 'Private · Preview reads the first body line of this revision only.'}
          </Text>
        </View>
      )}
    </View>
  )
}
mount(() => <Window id="main">{Workspace}</Window>)
