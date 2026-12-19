"""Run only the pinned, local, restricted Phase 3B image. No host CAD execution."""
from pathlib import Path
import subprocess,sys,json,hashlib

IMAGE='forma3d-phase3b-scorer:1'
REPO=Path(__file__).resolve().parents[2]

def image_id():
    info=subprocess.check_output(['docker','image','inspect',IMAGE,'--format','{{.Id}}'],text=True).strip()
    if not info.startswith('sha256:'):
        raise ValueError('Local image required')
    return info

def sandbox(folder,mode,label,image=None):
    folder=folder.resolve(strict=True)
    scores=folder/'scores'
    scores.mkdir(exist_ok=True)
    if not label.isalnum() or mode not in ('control','dev','private','english','bilingual'):
        raise ValueError('Invalid score invocation')
    output=label+'.scored.jsonl'
    if (scores/output).exists():
        raise FileExistsError(output)
    cmd=['docker','run','--rm','--pull=never','--network','none','--read-only',
         '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
         '--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534',
         '--memory','2g','--memory-swap','2g','--cpus','2','--pids-limit','64',
         '--env','OPENBLAS_NUM_THREADS=1','--env','OMP_NUM_THREADS=1']
    for src,dst in [(REPO/'training/generative_cad','/app/training/generative_cad'),
                    (REPO/'backend/generative_cad','/app/backend/generative_cad'),
                    (folder,'/input'),(scores,'/scores')]:
        if ',' in str(src):
            raise ValueError('Unsupported mount path')
        cmd.extend(['--mount',f'type=bind,source={src},target={dst}'+('' if dst=='/scores' else ',readonly')])
    cmd.extend([image or image_id(),'python','-B','-m'])
    prediction='/input/'+label+'.jsonl'
    target='/scores/'+output
    if mode in ('english','bilingual'):
        if mode=='english':
            cmd.extend(['training.generative_cad.evaluate','score','training/generative_cad/phase3b/data/english-eval.jsonl'])
        else:
            cmd.extend(['training.generative_cad.phase3b.score','training/generative_cad/data/test.jsonl'])
        cmd.extend([prediction,target,'--isolated'])
    else:
        cmd.extend(['training.generative_cad.phase3fc_score',mode,'/input/cases.jsonl',prediction,target])
    subprocess.run(cmd,check=True)

if __name__=='__main__':
    sandbox(Path(sys.argv[1]),*sys.argv[2:])
