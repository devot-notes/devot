"""Measure only the direct Linux NSH test process launched here, no other processes.
Use wait4 for peak RSS (including subprocess accounting). End-of-stage RSS is the
median of the last 60 ms of the 120 ms pause. Never assign it to a single object.
"""
import json, os, shutil, subprocess, sys, tempfile, time
from pathlib import Path
from statistics import median

root = Path(__file__).parent
control,candidate,output = map(Path,sys.argv[1:4])
driver=(root/"Resident.test.tsx.in").read_text()
rows=[]


# Diagnostic variants run only in disposable copies. Only "normal" validates
# and persists edits. None of the other variants can ship or be benchmark wins.
def isolate(test,driver,arm):
    app=test/"App.tsx"
    source=app.read_text()
    start=source.index("            <Editor\n")
    end=source.index("\n            />",start)+len("\n            />")
    event=source.index("              onChange={(event) => {",start,end)
    if arm=="adapter":
        source=source[:start]+'            <Text>{source().length}</Text>'+source[end:]
    elif arm in ('local','mirror'):
        replace='              onChange={(event) => source.set(event.value)}' if arm=='mirror' else ''
        source=source[:event]+replace+'\n            />'+source[end:]
    elif arm!="normal":
        raise ValueError(arm)
    app.write_text(source)
    # No save in attribution trials. Undo the complete typing group first.
    driver=driver[:driver.index("  await stage('split'")]
    if arm!='adapter':
        driver+="""
  await stage('warm',async()=>{
    await app.type('id:source','z')
    await app.keyboard.press('mod+z')
    await app.keyboard.press('mod+down')
  })
  await stage('burst',async()=>{
    for(const key of 'abcdefghijklmnopqrstuvwxyz1234')await app.keyboard.press(key)
  })
  await stage('undone',async()=>{
    await app.keyboard.press('mod+z')
  })
  await stage('readback',async()=>{
    if(app.value('id:source')!==sample.read())throw Error('Undo group')
  })
"""
    return driver+"""
  await stage('away',()=>example('Table sample','Ready'))
  await stage('reopen',()=>example(sample.title,'Ready'))
  app.dispose()
  console.log('LIFE '+JSON.stringify({large,marks}))
})
"""


def run(kit,arm,large):
    with tempfile.TemporaryDirectory(prefix='qa-resident-') as tmp:
        test=Path(tmp)
        for f in kit.iterdir():
            if f.is_file() and f.suffix in ('.js','.ts','.tsx','.png','.json'):
                shutil.copy(f,test/f.name)
        script=isolate(test,driver,arm) if '--isolate' in sys.argv else driver
        (test/'Resident.test.tsx').write_text(script.replace('const large = true','const large = '+str(large).lower()))
        samples=[]
        with tempfile.TemporaryFile() as log:
            p=subprocess.Popen(['nsh','test','Resident.test.tsx'],cwd=test,stdout=log,stderr=subprocess.STDOUT)
            status=Path('/proc')/str(p.pid)/'status'
            while True:
                pid,code,usage=os.wait4(p.pid,os.WNOHANG)
                if pid:
                    p.returncode=os.waitstatus_to_exitcode(code)
                    break
                info=dict(line.split(':',1) for line in status.read_text().splitlines() if ':' in line)
                if 'VmRSS' in info:
                    samples.append([time.time_ns()//1000000,*[int(info[name].split()[0]) for name in ('VmRSS','RssAnon','VmHWM')]])
                time.sleep(.008)
            log.seek(0)
            lines=log.read().decode().splitlines()
            if p.returncode:
                raise RuntimeError([s[:190] for s in lines[-10:]])
        data,=[json.loads(s[5:]) for s in lines if s.startswith('LIFE ')]
        assert data['large']==large
        metrics={}
        first=data['marks'][0][1]
        for name,start,end,elapsed in data.pop('marks'):
            region=[s for s in samples if end+60 <= s[0] < end+120]
            if name=='dispose':
                metrics[name]=dict(ms=elapsed)
                continue
            if not region:
                raise RuntimeError((name, start-first,end-first,samples[0][0]-first,samples[-1][0]-first))
            metrics[name]=dict(ms=elapsed,rss=median(s[1] for s in region)/1024,
                               anon=median(s[2] for s in region)/1024,hwm=max(s[3] for s in region)/1024)
        return dict(**data,arm=arm,peakMiB=usage.ru_maxrss/1024,cpu=usage.ru_utime+usage.ru_stime,metrics=metrics)


modes=['adapter','local','mirror','normal']
for large in ([True] if '--probe' in sys.argv or '--isolate' in sys.argv else [False,True]):
    for arm in (modes+modes[::-1] if '--isolate' in sys.argv else ['control'] if '--probe' in sys.argv else ['control','candidate','candidate','control']):
        row=run(candidate if arm=='candidate' else control,arm,large)
        print(large,arm,round(row['peakMiB'],2),{n:round(m['rss'],1) for n,m in row['metrics'].items() if 'rss' in m},flush=True)
        rows.append(row)
        output.write_text(json.dumps(rows,indent=2)+'\n')
