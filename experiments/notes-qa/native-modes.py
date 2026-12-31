"""Generate a native-only material comparison without modifying any app source.
Use the printed temporary directory on an isolated Mac. No command is launched.
"""
from pathlib import Path
import json
import shutil
import sys
import tempfile

kit = Path(sys.argv[1]).resolve()
here = Path(__file__).parent
if json.loads((kit/"nsh.json").read_text()).get("id") != "org.devot.notes.nshqa.batchqa":
    raise ValueError("Expected the isolated v15 synthetic kit")
folder = Path(tempfile.mkdtemp(prefix="notes-native-modes-"))
for name in ("App.tsx","Reading.tsx","Library.tsx","FormatPalette.tsx","Outline.tsx",
             "catalog.ts","chrome.ts","document.js","document.d.ts","shelf.ts",
             "Weekly.png","fixture.ts","nsh.json","tsconfig.json","THIRD_PARTY.txt"):
    file = kit/name
    if file.is_symlink() or not file.is_file():
        raise ValueError("Invalid kit")
    shutil.copy(file, folder/name)

# Only the test driver changes. Fail before taking a sample if opt-in is
# unsupported. Alternate fresh processes, never the OS accessibility settings.
for arm in ("Solid","Glass"):
    choose = """
  if(!app.count('id:material-control') || !app.count('Glass off'))
    throw Error('Native material comparison unavailable on this host')
  const frame=JSON.stringify(app.layout('id:mode-bar'))
"""
    if arm == "Glass":
        choose += """
  await app.press('id:material-control')
  await app.waitFor('Glass on')
"""
    choose += """
  if(JSON.stringify(app.layout('id:mode-bar'))!==frame)throw Error('Mode geometry')
  console.log('MATERIAL_REQUEST ' + app.texts('id:material-label').join(''))
"""
    for workload, source in (("End","CommandProfile"),("First","CommandProfile"),
                             ("Palette","CommandProfile"),("Read200","ReaderProfile"),
                             ("Read5M","ReaderProfile"),("Notes1k","Browse"),("Notes10k","Browse")):
        case = (here/(source+".test.tsx.in")).read_text()
        if source == "Browse":
            # AppKit lacks the headless workCounts hook. Keep the timing,
            # bounded-list assertion, query results and note switch intact.
            assert case.count("app.workCounts()")==2
            for name in ('before','after'):
                case = case.replace("  const "+name+" = app.workCounts()\n","")
            case=case.replace("before, after, ", "")
            assert 'workCounts()' not in case and 'before, after' not in case
            case=case.replace("  for (let i = 0; i < 5; i++) {",
                              "  if(full) throw Error('List was not bounded')\n  for (let i = 0; i < 5; i++) {")
            assert 'List was not bounded' in case
        if source == "CommandProfile":
            place = {"End":"end","First":"start","Palette":"palette"}[workload]
            case = case.replace("const rounds = 4","const rounds = 16").replace("'end'",repr(place),1)
        if workload == "Read5M":
            case = case.replace("const large = false","const large = true")
        if workload == "Notes10k":
            case = case.replace("const size: number = 1000","const size: number = 10000")
        ready = "await app.waitFor('Ready')"
        assert ready in case
        case = case.replace(ready,ready+choose,1)
        case = case.replace("  const body = app.value('id:source')!",
                            "  await app.waitFor('Glass "+("on" if arm=="Glass" else "off")+"')\n  const body = app.value('id:source')!",1)
        (folder/(arm+workload+".test.tsx")).write_text(case)
print(folder)
