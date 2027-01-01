"""Fault injection into test copies only. Use the generated synthetic find kit."""
from pathlib import Path
import subprocess
import sys
import tempfile

kit = Path(sys.argv[1])
source = (kit / 'App.tsx').read_text()
needle = 'if (encoded !== stored) await Storage.setItem(key, encoded)'
assert source.count(needle) == 1
assert (kit / 'nsh.json').read_text().find('org.devot.notes.nshqa.batchqa') >= 0

# Exit tests exercise a simulated clipboard and window lifecycle. Keep these
# out of the generated app's native test list and off the system clipboard.
with tempfile.TemporaryDirectory(prefix='devot-exit-guard-') as temp:
    path = Path(temp)
    for f in kit.iterdir():
        if f.is_file() and f.suffix in ('.png', '.ts', '.tsx', '.js', '.json'):
            (path / f.name).write_bytes(f.read_bytes())
    suite = Path(__file__).with_name('Exit.test.tsx.in').read_text()
    (path / 'Exit.test.tsx').write_text(suite)
    subprocess.run(['nsh', 'check', '--tsc', str(Path('node_modules/.bin/tsc').absolute())], cwd=path, check=True)
    subprocess.run(['nsh', 'test', 'Exit.test.tsx'], cwd=path, check=True)

start = """import { open, test } from 'nsh/test'
test('GUARD', async () => {
  const app = await open('./App.tsx', { platform: 'macos', width: 1320, height: 820 })
  await app.waitFor('Ready')
  await app.press('Library')
  await app.waitFor('1,000 notes')
  await app.press('id:row-1')
  await app.waitFor('Ready')
  const title = () => app.texts('id:active-title').join('')
  if (title() !== 'Note 1') throw Error('Wrong start')
  const initial = app.value('id:source')
"""

pending = """
  await app.press('Save QA')
  await app.waitFor('Pending fixture write')
  await app.window('main').pressClose()
  await app.quitRequest()
  if(app.quit() || !app.windowIds().includes('main') || app.dialogs().length!==2 ||
    app.dialogs().some(d=>d.buttons.length!==1)) throw Error('Pending exit')
  await app.press('id:row-2')
  await app.press('New note')
  await app.waitFor('Save changes before managing notes')
  if (title() !== 'Note 1' || app.value('id:source') !== initial) throw Error('Pending switch')
"""

failed = """
  await app.type('id:source', 'z')
  await app.press('Save QA')
  await app.waitFor('Save failed · keep this window open')
  await app.press('Undo')
  await app.waitUntil(() => app.value('id:source') === initial)
  await app.quitRequest()
  if(app.quit() || !app.dialogs().length)throw Error('Unconfirmed write exited')
  await app.press('id:row-2')
  await app.waitFor('Save changes before switching')
  if (title() !== 'Note 1') throw Error('Switched on unconfirmed write')
  await app.press('Save QA')
  await app.waitFor('Saved')
  await app.press('id:row-2')
  await app.waitUntil(() => title() === 'Note 2')
"""

quota = """
  await app.type('id:source','\u4e94🙂')
  const value = app.value('id:source')
  const before = JSON.stringify(app.storage())
  const clipboard = app.clipboard()
  await app.press('Save QA')
  await app.waitFor('Save failed · keep this window open')
  if(!app.dialogs().at(-1)?.message?.includes('full or unavailable')) throw Error('No quota warning')
  await app.quitRequest()
  if(app.quit() || app.value('id:source')!==value || app.clipboard()!==clipboard ||
    JSON.stringify(app.storage())!==before) throw Error('Unsafe quota failure')
"""

for name, fault, steps in [
    ('Quota rejection preserves the checkpoint and draft', """
        throw Object.assign(new Error('Quota'), {code:'ERR_NSH_QUOTA_EXCEEDED'})
    """, quota),
    ('Pending clean save blocks navigation', """
        status.set('Pending fixture write')
        await new Promise<void>(() => {})
    """, pending),
    ('A failed pre-write requires a verified retry even after Undo', """
        if (submitted !== savedBody) throw Error('Fixture error')
    """ + needle, failed),
]:
    with tempfile.TemporaryDirectory(prefix='devot-notes-guard-') as temp:
        path = Path(temp)
        for f in kit.iterdir():
            if f.is_file() and f.suffix in ('.png', '.ts', '.tsx', '.js', '.json'):
                (path / f.name).write_bytes(f.read_bytes())
        (path / 'App.tsx').write_text(source.replace(needle, fault))
        (path / 'Guard.test.tsx').write_text(start.replace('GUARD', name) + steps + '})\n')
        subprocess.run(['nsh', 'test', 'Guard.test.tsx'], cwd=path, check=True)

# nsh/test serializes gestures while its onPick callback is running. Pause
# after the real picker returned and only inside this disposable app copy.
with tempfile.TemporaryDirectory(prefix='devot-chart-guard-') as temp:
    path = Path(temp)
    for f in kit.iterdir():
        if f.is_file() and f.suffix in ('.png', '.ts', '.tsx', '.js', '.json'):
            (path / f.name).write_bytes(f.read_bytes())
    app = source
    for marker, replacement in [
        ('async function attach()', 'let resume: (()=>void)|undefined; async function attach()'),
        ('const now = await editor.selections()', """await new Promise<void>(resolve=>{resume=resolve; editor.focus(); status.set('Paused')})
          const now = await editor.selections()"""),
        # Reuse the same help button, without changing the measured header.
        ('onPress={() => help.set(!help())}', 'onPress={()=>resume?.()}'),
        ('>Original controls</Text>', '>Finish pick</Text>'),
    ]:
        assert app.count(marker)==1
        app = app.replace(marker,replacement)
    (path / 'App.tsx').write_text(app)
    suite = (kit / 'Attachment.test.tsx').read_text().split("test('Pick Weekly.png")[0]
    (path / 'Guard.test.tsx').write_text(suite+"""
    for(const move of [false,true])test('Pending PNG rejects '+(move?'caret motion':'an edit'),async()=>{
      const app=await setup()
      await app.type('id:source','X')
      await app.press('Attach PNG')
      await app.waitFor('Paused')
      if(move)await app.keyboard.press('left')
      else await app.type('id:source','Y')
      await app.press('Finish pick')
      await app.waitFor(move?'Caret moved · choose again':'Edited')
      await app.press('Save QA')
      await app.waitFor('Saved')
      const copy=await setup(app.storage())
      if(copy.value('id:source')!==(move?'X':'XY')+original)throw Error('Stale attachment')
    })
    """)
    subprocess.run(['nsh','test','Guard.test.tsx'],cwd=path,check=True)
