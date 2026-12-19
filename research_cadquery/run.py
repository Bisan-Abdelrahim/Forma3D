"""Docker RPC. No host mounts, no Python source evaluation outside Docker."""
import json,base64,subprocess,uuid,sys,ast,statistics,threading,hashlib
from pathlib import Path
from .generate import P,verify
from training.generative_cad.contract import strict_json,normalize
R=P/'results'
def save(path,obj):
    path.write_text(json.dumps(obj,indent=2,allow_nan=False),encoding='utf8')
def invoke(folder,job):
    mode=job['mode']
    name='cq-'+uuid.uuid4().hex
    cmd=['docker','run','--rm','-i','--pull=never','--name',name,'--network=none','--read-only',
         '--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=48',
         '--memory=1500m','--memory-swap=1500m','--cpus=2','--ulimit','fsize=6291456:6291456',
         '--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=96m,mode=1777','--workdir=/tmp',
         '-e','HOME=/tmp','-e','OPENBLAS_NUM_THREADS=1','-e','OMP_NUM_THREADS=1',
         IMAGE,'python','-IB','-c',(P/('topology_worker.py' if mode=='topology' else 'worker.py')).read_text(encoding='utf-8-sig')]
    p=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    buf=bytearray()
    def stream():
        while chunk:=p.stdout.read(65536):
            buf.extend(chunk)
            if len(buf)>18000000:
                p.kill()
                break
    reader=threading.Thread(target=stream)
    reader.start()
    try:
        p.stdin.write(json.dumps(job).encode())
        p.stdin.close()
        p.wait(timeout=60)
    except (subprocess.TimeoutExpired,BrokenPipeError):
        p.kill()
    finally:
        if p.wait()!=0:
            subprocess.run(['docker','kill',name],capture_output=True,timeout=15)
        reader.join()
    log,sep,payload=bytes(buf).rpartition(b'\nRESULT=')
    (folder/(mode+'.log')).write_bytes((log if sep else bytes(buf))[:64000])
    if p.returncode or not sep:return dict(error='worker failure '+str(p.returncode))
    result=json.loads(payload)
    for k in ['stl','step','png']:
        if k in result:
            raw=base64.b64decode(result.pop(k),validate=True)
            if len(raw)>6000000:raise ValueError('size')
            (folder/('model.'+k)).write_bytes(raw)
    return result

def score(folder,job,c,truncated=False):
    folder.mkdir(parents=True,exist_ok=True)
    result=invoke(folder,job)
    if (folder/'model.stl').exists():
        args={k:base64.b64encode((folder/('model.'+k)).read_bytes()).decode() for k in ('stl','step') if (folder/('model.'+k)).exists()}
        result.update(invoke(folder,dict(mode='measure',**args,material=c['material'],void=c['void'],brep_volume=result.get('brep_volume'))))
    result['geometry']=bool(result.get('geometry') and result.get('brep_valid',True) and result.get('solids',1)==1)
    result['size']=result['geometry'] and all(abs(x-y)<=PLAN['dimensions_mm'] for x,y in zip(result['dimensions'],c['dimensions'],strict=True))
    result['volume_ok']=result['geometry'] and abs(result['volume']/c['volume']-1)<=PLAN['volume_relative']
    result['features']=result['geometry'] and not any(result['misses'].values())
    result['full']=all(result.get(k) for k in ['executed','size','volume_ok','features']) and not truncated
    save(folder/'measurements.json',result)
    return result

def controls():
    c=dict(dimensions=[10,12,8],volume=960,material=[[5,6,4]],void=[[11,2,2]])
    good='import cadquery as cq\nresult=cq.Workplane("XY").box(10,12,8)\ncq.exporters.export(result,"./stlcq/0001/000101.stl")'
    trials=[dict(mode='cad',source=good),dict(mode='cad',source='import os\n'+good),
            dict(mode='cad',source='result=1/0'),dict(mode='scad',design={},parts=[dict(source='cube([10,12,8]);')]),
            dict(mode='scad',design={},parts=[dict(source='cube(;')])]
    tests=[score(R/'controls'/str(i),j,c) for i,j in enumerate(trials)]
    assert [bool(t['full']) for t in tests]==[True,False,False,True,False] and tests[0]['step_valid'],tests
    assert 'blocked' in tests[1]['error'] and 'ZeroDivision' in tests[2]['error'] and 'OpenSCAD' in tests[4]['error']
    save(R/'verified.json',dict(image=IMAGE,worker=hashlib.sha256((P/'worker.py').read_bytes()).hexdigest()))

def extract(folder,label,r):
    src=r['text'].strip()
    if label=='cq':
        (folder/'source.py.txt').write_text(src,encoding='utf8')
        r['extracted']=bool(src)
        try:
            tree=ast.parse(src)
            r['numeric_variables']={a.targets[0].id:a.value.value for a in tree.body if isinstance(a,ast.Assign) and isinstance(a.targets[0],ast.Name) and isinstance(a.value,ast.Constant) and type(a.value.value) in (int,float)}
        except SyntaxError:r['syntax_error']=True
        return dict(mode='cad',source=src)
    r.update(manifest=False,extracted=False)
    try:
        d=strict_json(src)
        try:normalize(d,r['sample_id']);r['manifest']=True
        except Exception:pass
        parts=d.get('components') or ([dict(source=d['source'])] if d.get('source') else [])
        if not parts or not all(isinstance(q,dict) and (q.get('source') or (q.get('module') and d.get('source'))) for q in parts):return
        save(folder/'source.json',d)
        r['extracted']=True
        r['parameters']=d.get('parameters',[])
        return dict(mode='scad',design=d,parts=parts)
    except (TypeError,AttributeError,ValueError,KeyError):return

def run(label):
    assert json.loads((R/'verified.json').read_text())==dict(image=IMAGE,worker=hashlib.sha256((P/'worker.py').read_bytes()).hexdigest())
    raw=[json.loads(l) for l in (P/(label+'.jsonl')).read_text(encoding='utf8').splitlines()]
    assert [r['sample_id'] for r in raw]==[c['sample_id'] for c in PLAN['cases']]
    for r,c in zip(raw,PLAN['cases']):
        folder=R/label/r['sample_id']
        folder.mkdir(parents=True,exist_ok=True)
        job=extract(folder,label,r)
        if job:r.update(score(folder,job,c,r['hit_token_limit']))
        print(label,r['sample_id'],r.get('full'),r.get('error','')[:120],flush=True)
    save(R/(label+'.json'),raw)
def setup():
    global IMAGE,PLAN
    verify()
    IMAGE=subprocess.check_output(['docker','image','inspect','forma-cq:1','--format','{{.Id}}'],text=True).strip()
    PLAN=json.loads((P/'panel.json').read_text())
if __name__=='__main__':
    setup()
    for label in sys.argv[1:]:
        if label=='controls':controls()
        else:run(label)


