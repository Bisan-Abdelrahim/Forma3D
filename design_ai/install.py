from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib,subprocess,zipfile,time
root=Path('models/q35-b13520')
git='https://github.com/ggml-org/llama.cpp/releases/download/b13520/'
hf='https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/'
files=[
('llama-b13520-bin-win-cuda-12.4-x64.zip',407802331,'e5cf90f168c26d78903d57de1842e766ff2848f986ecd94353d03761d4dd05f5'),
('cudart-llama-bin-win-cuda-12.4-x64.zip',391443627,'8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6'),
('Qwen3.5-9B-Q4_K_M.gguf',5680522464,'03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8')]
def download(name,size,digest):
    dest=root/name
    if not dest.exists():
        chunk=32*1024**2
        def get(a):
            b=min(size,a+chunk)
            path=root/(name+'.part'+str(a))
            if path.exists() and path.stat().st_size==b-a:return path
            url=(hf if name.endswith('gguf') else git)+name
            for j in range(6):
                r=subprocess.run(['curl.exe','-fsSL','--max-time','200','-r',f'{a}-{b-1}',url+f'?part={a}&attempt={j}','-o',str(path)])
                if not r.returncode and path.stat().st_size==b-a:return path
                time.sleep(3)
            raise ValueError(path)
        with ThreadPoolExecutor(5) as pool:
            parts=list(pool.map(get,range(0,size,chunk)))
        with dest.open('xb') as out:
            for path in parts:out.write(path.read_bytes())
    with dest.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==digest
    print(name,'verified',flush=True)
    for p in root.glob(name+'.part*'):
        if p.name.split('.part')[-1].isdigit():p.unlink()
    if name.endswith('.zip'):
        with zipfile.ZipFile(dest) as z:
            for member in z.infolist():
                assert (root/member.filename).resolve().is_relative_to(root.resolve())
            z.extractall(root)
if __name__=='__main__':
    root.mkdir(exist_ok=True)
    for file in files:download(*file)
