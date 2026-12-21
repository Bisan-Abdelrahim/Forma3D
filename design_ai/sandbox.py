"""Use the Phase CQ worker protocol with a fixed trusted kernel, never model code."""
from pathlib import Path
import json,base64,time,os
import subprocess,threading,uuid

ROOT=Path(__file__).resolve().parent
IMAGE='sha256:6fd729a60047a681ee9f832094ba6f3e870395468f57df9b87c21043a2e38c24'
def source(*names):
    return '\n'.join((ROOT/(n+'.py')).read_text(encoding='utf-8-sig') for n in names)
def invoke(folder,job):
    mode=job['mode']
    if mode=='generate':
        script=source('openrouter_worker')
    elif mode=='measure':
        script=source('tools','openrouter_checks','inspection')
    elif mode=='topology':
        script=(ROOT.parent/'research_cadquery/topology_worker.py').read_text(encoding='utf-8-sig')
    else:
        script=source('tools','kernel','inspection')
    name='cq-'+uuid.uuid4().hex
    cmd=['docker','run','--rm','-i','--pull=never','--name',name,'--network=none','--read-only',
         '--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=48',
         '--memory=1500m','--memory-swap=1500m','--cpus=2','--ulimit','fsize=6291456:6291456',
         '--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=96m,mode=1777','--workdir=/tmp',
         '-e','HOME=/tmp','-e','OPENBLAS_NUM_THREADS=1','-e','OMP_NUM_THREADS=1',
         IMAGE,'env','-i','HOME=/tmp','PATH=/usr/local/bin:/usr/bin:/bin',
         'OPENBLAS_NUM_THREADS=1','OMP_NUM_THREADS=1','python','-IB','-c',script]
    env={k:v for k,v in os.environ.items() if k.upper() in ('PATH','SYSTEMROOT','USERPROFILE','HOME','TEMP','TMP','LOCALAPPDATA','APPDATA')}
    p=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=env)
    buf=bytearray()
    def stream():
        while chunk:=p.stdout.read(65536):
            buf.extend(chunk)
            if len(buf)>18000000:
                p.kill()
                break
    reader=threading.Thread(target=stream)
    reader.start()
    data=json.dumps(job).encode()
    def send():
        try:
            with p.stdin:p.stdin.write(data)
        except BrokenPipeError:pass
    writer=threading.Thread(target=send)
    writer.start()
    try:
        p.wait(timeout=60)
    except (subprocess.TimeoutExpired,BrokenPipeError):
        p.kill()
    finally:
        if p.wait()!=0:
            subprocess.run(['docker','kill',name],capture_output=True,timeout=15,env=env)
        writer.join()
        reader.join()
        p.stdout.close()
        p.stdin.close()
    log,sep,payload=bytes(buf).rpartition(b'\nRESULT=')
    (folder/(mode+'.log')).write_bytes((log if sep else bytes(buf))[:64000])
    if p.returncode or not sep:return dict(error='worker failure '+str(p.returncode))
    result=json.loads(payload)
    if mode=='generate':return result
    for k in ['stl','step','png']:
        if k in result:
            raw=base64.b64decode(result.pop(k),validate=True)
            if len(raw)>6000000:raise ValueError('size')
            (folder/('model.'+k)).write_bytes(raw)
    return result

def save(folder,name,data):
    (folder/name).write_text(json.dumps(data,indent=2,allow_nan=False),encoding='utf8')
def export(folder,job):
    start=time.perf_counter()
    script=source('tools','kernel')+'\nimport json\nplan=json.loads('+repr(json.dumps(job,allow_nan=False))+')\nparts=build(plan["parameters"],plan["components"],plan.get("overrides"))\nresult=cq.Compound.makeCompound(list(parts.values()))\n'
    (folder/'design.py.txt').write_text(script,encoding='utf8')
    out=invoke(folder,dict(mode='plan',**job))
    if 'issues' not in out:raise RuntimeError(str(out))
    if (folder/'model.stl').exists():
        view=invoke(folder,dict(mode='topology',input=base64.b64encode((folder/'model.stl').read_bytes()).decode()))
        if 'error' in view:out['preview_error']=view['error']
    out['execution_seconds']=time.perf_counter()-start
    save(folder,'inspection.json',out)
    return out
