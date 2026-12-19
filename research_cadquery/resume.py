"""Bounded HTTP ranges for the large shard if a single download stalls."""
from concurrent.futures import ThreadPoolExecutor
import hashlib,subprocess,time
from .verify_weights import D,weights
name=next(iter(weights))
file=D/name
temp=D/(name+'.ranges')
url='https://huggingface.co/ricemonster/Text-to-CadQuery-Qwen2.5-3B/resolve/476f6247f2f0eb41b15deaf1dae7ace5945c6ecc/'+name
size=4957560304
chunk=16777216
def block(a):
    if file.exists():return
    b=min(a+chunk,size)
    for attempt in range(5):
        r=subprocess.run(['curl.exe','-fsSL','--max-time','100','-r',f'{a}-{b-1}',url+f'?download=true&part={a}'],stdout=subprocess.PIPE)
        if not r.returncode and len(r.stdout)==b-a:
            with temp.open('r+b') as f:
                f.seek(a)
                f.write(r.stdout)
            return
        time.sleep(3)
    raise RuntimeError(a)
if __name__=='__main__' and not file.exists():
    with temp.open('xb') as out:
        cache=list((D/'.cache/huggingface/download').glob('*.incomplete'))
        if len(cache)==1 and cache[0].stat().st_size>=786432000:
            with cache[0].open('rb') as src:
                for i in range(75):out.write(src.read(10485760))
        start=out.tell()
    with ThreadPoolExecutor(4) as executor:
        for i,_ in enumerate(executor.map(block,range(start,size,chunk))):
            if i%16==0:print(i,flush=True)
    if not file.exists():
        with temp.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==weights[name]
        temp.rename(file)
