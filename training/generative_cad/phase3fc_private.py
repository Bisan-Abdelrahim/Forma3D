"""Owner only. Never invoked during public selection. No private paths by default."""
import argparse
from collections import Counter
import hashlib
from pathlib import Path
import os
from .contract import chat, MODEL_KEYS, strict_json
from .dataset import write_jsonl
from .phase3fc_import import COMMIT,REPORT,TOKEN,WEIGHT,tokenizer_for,token_ids
from .phase3fc_results import (DEV,SELECTION,selected,check,compare,now,read,sha,
                               require,save,sealed,infer,sandbox,verify)
from .phase3fc_isolate import REPO

LOCK='7c85580f62b1a6c92692d8530a84ed890fc5db86c70174e7ac1d75a97fd86625'
TASKS=dict(generate=24,modify=8,repair=8)

def prompt(row):
    task=row['task']
    prior=None if task=='generate' else row['previous']
    if task!='generate':
        require(isinstance(prior,dict) and prior.keys()==MODEL_KEYS,'unsupported previous design')
    messages=chat(task,row['instruction'],previous=prior)
    return dict(sample_id=row['sample_id'],messages=messages+[dict(role='assistant',content='')])

def criteria(a,b):
    def delta(key,group='metrics'):
        return b[group][key][0]-a[group][key][0]
    gain=delta('generate','tasks')
    return dict(net_generation=gain>=3,percentage_points=100*gain>=15*24,
                overall=delta('full')>0,
                **{k:delta(k,'tasks')>=-1 for k in ['modify','repair']},
                **{k:delta(k)>=-1 for k in ['assembly','replay']},
                **{k:b['metrics'][k][0]>=36 for k in ['json','manifest','geometry']},
                memory=max(b['allocated'],b['reserved'])<=2**32,
                latency=b['latency']<=1.2*a['latency'])

def separate(source,dest):
    paths=[source,dest,REPO]
    require(all(not str(p).startswith('\\\\') for p in paths),'local disk only')
    require(all(not a.is_relative_to(b) for i,a in enumerate(paths)
                for j,b in enumerate(paths) if i!=j),'directories overlap')

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--frozen',required=True,type=Path)
    cli.add_argument('--output',required=True,type=Path)
    cli.add_argument('--confirm-identical-frozen-binding',action='store_true',required=True,
                     help='Only if independently recorded binding rules exactly match dev/protocol.json')
    args=cli.parse_args()
    os.environ.update(HF_HUB_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',WANDB_DISABLED='true')
    require(Path.cwd().resolve()==REPO and sha(SELECTION)==LOCK,'public selection required')
    image=check()
    plan=sealed()
    models={'v1':plan['models']['v1'],'v2':selected()}
    source=args.frozen.resolve(strict=True)
    folder=args.output.resolve()
    separate(source,folder)
    require(not folder.exists() and folder.parent.is_dir(),'use a new local output directory')
    manifest=source/'freeze-manifest.json'
    cases=source/'cases.jsonl'
    require(all(p.resolve(strict=True)==p for p in [manifest,cases]),'no links')
    require(sha(manifest)==COMMIT,'wrong freeze')
    record=read(manifest)
    raw=cases.read_bytes()
    digest=hashlib.sha256(raw).hexdigest()
    require(record['private_cases_sha256']==digest and record['development_report_sha256']==REPORT
            and record['version']=='v2-private-1' and record['case_count']==40 and record['tasks']==TASKS,'wrong corpus')
    lines=raw.splitlines()
    rows=[strict_json(line.decode('utf8')) for line in lines]
    require(len(rows)==len({r['sample_id'] for r in rows})==40 and Counter(r['task'] for r in rows)==TASKS
            and all(r['language']=='en' for r in rows),'invalid pairs')
    aliases=[dict(r,sample_id=f'case{i:02}') for i,r in enumerate(rows,1)]
    prompts=[prompt(r) for r in aliases]
    tokenizer=tokenizer_for(TOKEN,True)
    lengths=[len(token_ids(tokenizer,p['messages'][:-1],True)) for p in prompts]
    require(max(lengths)+640<=1536,'context overflow, stop before inference')
    assembly=[r['sample_id'] for r in aliases if len(next(c['ids'] for c in r['assertions'] if c['kind']=='components'))>1]
    folder.mkdir()
    inputs=folder/'prompts.jsonl'
    write_jsonl(inputs,prompts)
    def fingerprints():
        for model in models.values():
            path=Path(model['path'])
            require(sha(path/WEIGHT)==model['sha256'] and sha(path/'adapter_config.json')==model['config'],'adapter changed')
        return dict(selection=sha(SELECTION),models=models,image=image,scorer=sha(DEV/'scorer.json'),
                    entry=sha(Path(__file__)),prompts=sha(inputs),
                    tokenizer={p.name:sha(p) for p in Path(TOKEN).iterdir() if p.suffix in ('.json','.jinja')})
    hashes=fingerprints()
    frozen=folder/'run-lock.json'
    save(frozen,dict(utc=now(),hashes=hashes,commitment=COMMIT,case_digest=digest,
         records=[hashlib.sha256(line).hexdigest() for line in lines],tasks=TASKS,assembly=assembly,
         replay=40,validity_denominator=40,role_rule_confirmed=True,
         settings={k:plan[k] for k in ['base','revision','gpu','quantization','context','completion','decode','binding','full']},
         dtype='torch.bfloat16',prefix_lengths=lengths))
    lock=sha(frozen)
    for label,model in models.items():
        require(check()==image and fingerprints()==hashes and sha(frozen)==lock,'run lock changed')
        infer(folder,label,model)
    verify(folder,['v1','v2'],inputs)
    require(check()==image and fingerprints()==hashes and sha(frozen)==lock,'run lock changed')
    # Only the isolated scoring phase needs the reference rows. Never pass them to generation.
    write_jsonl(folder/'cases.jsonl',aliases)
    for label in models:
        sandbox(folder,'private',label,image)
    result=compare(folder,['v1','v2'],inputs)
    for summary in result['summary'].values():
        require(summary['metrics']['assembly'][1]==len(assembly) and summary['metrics']['replay'][1]==40,'denominators')
    gates=criteria(result['summary']['v1'],result['summary']['v2'])
    save(folder/'paired.json',dict(**result,run_lock=lock,gates=gates,automatic_pass=all(gates.values())))
    print('Owner comparison complete. Review paired.json and independent role decisions locally.')

if __name__=='__main__':
    main()
