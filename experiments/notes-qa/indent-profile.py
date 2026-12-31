"""ABBA comparison with the same keyboard driver in both disposable kits."""
from pathlib import Path
import json, math, os, shutil, subprocess, sys, tempfile

a,b,output=map(Path,sys.argv[1:4])
template=Path(__file__).with_name('Indent.test.tsx.in').read_text()
trace='--trace' in sys.argv
rounds=4 if trace else 10


def run(kit,index):
    with tempfile.TemporaryDirectory(prefix="devot-qa-indent-") as tmp:
        root=Path(tmp)
        for f in kit.iterdir():
            if f.is_file() and f.suffix in ('.js','.ts','.tsx','.png','.json'):
                shutil.copy(f,root/f.name)
        case=template.replace('const rounds = 1','const rounds = '+str(rounds)).replace(
            'const sizes = [2, 3]', 'const sizes = ['+str(index)+']')
        (root/'Indent.test.tsx').write_text(case)
        if trace:
            app=root/'App.tsx'
            text=app.read_text()
            marker='const first = doc.change(event)'
            assert text.count(marker)==1
            app.write_text(text.replace(marker, """const tick = performance.now()
                  const first = doc.change(event)
                  if(event.edits.length>1)console.log('PHASE '+JSON.stringify([event.edits.length,performance.now()-tick]))"""))
        with tempfile.TemporaryFile() as log:
            p=subprocess.Popen(['nsh','test','Indent.test.tsx'],cwd=root,stdout=log,stderr=subprocess.STDOUT)
            _,code,usage=os.wait4(p.pid,0)
            p.returncode=os.waitstatus_to_exitcode(code)
            log.seek(0)
            lines=log.read().decode().splitlines()
            if p.returncode:
                raise RuntimeError([s[:230] for s in lines[-9:]])
        row,=[json.loads(s[7:]) for s in lines if s.startswith('INDENT ')]
        assert row['index']==index and len(row['indent'])==len(row['undo'])==rounds
        if trace:
            phases=[json.loads(s[6:]) for s in lines if s.startswith('PHASE ')]
            assert len(phases)==rounds*2+1 and all(n==5 for n,_ in phases)
            row['batches']=phases
        return dict(**row,peakMiB=usage.ru_maxrss/1024,cpu=usage.ru_utime+usage.ru_stime)


rows=[]
for index in [2,3]:
    for arm in ['control','candidate','candidate','control']:
        result=run(a if arm=='control' else b,index)
        rows.append(dict(arm=arm,**result))
        output.write_text(json.dumps(rows,indent=2)+'\n')
        print(index,arm,round(result['peakMiB'],1),round(result['cpu'],2),flush=True)
