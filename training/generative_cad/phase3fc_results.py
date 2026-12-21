"""Public selection and paired summaries. Run from the checkout root."""
from collections import Counter
from pathlib import Path
from statistics import median
from datetime import datetime, timezone
import sys,shutil
from .phase3fc_run import MODELS, OUT, ROOT, infer, read, read_jsonl, require, save, sealed, sha
from .phase3fc_isolate import image_id, sandbox
from .phase3e.audit import preflight

DEV=OUT/'dev'
SELECTION=OUT/'selection.json'
FROZEN={
    'english':(ROOT/'phase3b/data/english-eval.jsonl','224dcfeaba91ac30fee9a97547f0b3d6a842d2232e16d95809b335979706aa15'),
    'bilingual':(ROOT/'data/test.jsonl','a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0')}
FIELDS='json contract manifest execution geometry components primary replay full assembly retained modification_preservation truncated'.split()

def now():
    return datetime.now(timezone.utc).isoformat()

def implementation():
    files=[p for d in (ROOT,Path('backend/generative_cad')) for p in d.rglob('*.py')
           if not p.name.startswith(('test','phase3fc_private','phase3fc_report'))]
    return dict(image=image_id(),hashes={str(p):sha(p) for p in files},protocol=sha(DEV/'protocol.json'))

def check():
    sealed()
    require(implementation()==read(DEV/'scorer.json'),'scorer or image changed')
    return read(DEV/'scorer.json')['image']

def verify(folder,labels,source):
    base=None
    ids=[r['sample_id'] for r in read_jsonl(source)]
    require(len(set(ids))==len(ids),'duplicate input')
    for label in labels:
        raw=folder/(label+'.jsonl')
        meta=raw.with_suffix('.run.json')
        require(read(raw.with_suffix('.done.json'))==dict(predictions=sha(raw),metadata=sha(meta)),'prediction changed')
        config=read(meta)
        settings={k:config[k] for k in 'base requested_revision loaded_revision tokenizer gpu transformers torch dtype context_limit max_new_tokens decoding sample_ids dataset_sha256 generation'.split()}
        require(settings['dataset_sha256']==sha(source) and settings['sample_ids']==ids and
                [r['sample_id'] for r in read_jsonl(raw)]==ids,'unpaired inputs')
        require(base is None or settings==base,'protocol mismatch')
        base=settings
    return ids

def stats(rows,raw):
    counts={k:[sum(r[k] is True for r in rows),sum(r[k] is not None for r in rows)] for k in FIELDS}
    def group(key):
        return {v:[sum(r['full'] for r in rows if r[key]==v),n] for v,n in Counter(r[key] for r in rows).items()}
    return dict(metrics=counts,tasks=group('task'),complexity=group('complexity'),
                failures=dict(Counter(f for r in rows for f in set(r['failures']))),
                replay_failures=dict(Counter(f for r in rows for f in {t['kind'] for t in r.get('replay_checks',[]) if not t['passed']})),
                id_drift=sum(r.get('id_drift',False) for r in rows),
                latency=median(r['generation_seconds'] for r in raw),
                allocated=max(r['cuda_peak_allocated_bytes'] for r in raw),
                reserved=max(r['cuda_peak_reserved_bytes'] for r in raw))

def rank(s,v1,step):
    g,m,r=[s['tasks'][k][0] for k in ('generate','modify','repair')]
    penalty=sum(max(0,v1['tasks'][k][0]-s['tasks'][k][0]-1) for k in ('modify','repair'))
    total=s['metrics']['full'][0]
    return [total+g-2*penalty,total,min(m,r),s['metrics']['replay'][0],-s['metrics']['truncated'][0],-int(step)]

def compare(folder,labels,source):
    ids=verify(folder,labels,source)
    paired=[dict(sample_id=i) for i in ids]
    summary={}
    for label in labels:
        scores=folder/'scores'/(label+'.scored.jsonl')
        rows=list(read_jsonl(scores))
        require([r['sample_id'] for r in rows]==ids,'unpaired scores')
        summary[label]=dict(**stats(rows,list(read_jsonl(folder/(label+'.jsonl')))),scores=sha(scores),
                            **read(folder/(label+'.done.json')))
        for pair,row in zip(paired,rows):
            pair.update(task=row['task'],complexity=row['complexity'])
            pair[label]={k:row[k] for k in FIELDS}
    for pair in paired:
        pair['transitions']={label:{k:f"{int(pair['v1'][k])}->{int(pair[label][k])}" for k in FIELDS
                                   if pair['v1'][k] is not None} for label in labels[1:]}
    return dict(summary=summary,paired=paired)

def select():
    plan=sealed()
    result=compare(DEV,MODELS,DEV/'prompts.jsonl')
    s=result['summary']
    ranks={k:rank(s[k],s['v1'],k) for k in MODELS[1:]}
    winner=max(ranks,key=ranks.get)
    return dict(**result,ranks=ranks,winner=winner,adapter=plan['models'][winner],rule=plan['selection'],
                protocol=sha(DEV/'protocol.json'),scorer=sha(DEV/'scorer.json'))

def selected():
    record=read(SELECTION)
    record.pop('utc')
    require(record==select(),'selection changed')
    return record['adapter']

def regression():
    image=check()
    model=selected()
    preflight()
    for name,(source,digest) in FROZEN.items():
        require(sha(source)==digest,name)
        folder=OUT/name
        folder.mkdir(exist_ok=True)
        prior=Path('backend/outputs/phase3e/comparison')/name
        if not (folder/'v1.done.json').exists():
            for suffix in ['.jsonl','.run.json']:
                file='v1'+suffix
                with (prior/file).open('rb') as src,(folder/file).open('xb') as dst:
                    shutil.copyfileobj(src,dst)
            save(folder/'v1.done.json',dict(predictions=sha(folder/'v1.jsonl'),metadata=sha(folder/'v1.run.json')))
        if not (folder/'v2.done.json').exists():
            print('Frozen',name,flush=True)
            infer(folder,'v2',model,1280,source)
        verify(folder,['v1','v2'],source)
        for label in ['v1','v2']:
            if not (folder/'scores'/(label+'.scored.jsonl')).exists():
                sandbox(folder,name,label,image)

if __name__=='__main__':
    action=sys.argv[1]
    if action=='lock':
        sealed()
        preflight()
        save(DEV/'scorer.json',implementation())
        print(sha(DEV/'scorer.json'))
    elif action=='score':
        image=check()
        for label in sys.argv[2:]:
            require(label in MODELS,'model')
            verify(DEV,[label],DEV/'prompts.jsonl')
            sandbox(DEV,'dev',label,image)
    elif action=='select':
        check()
        result=select()
        save(SELECTION,dict(**result,utc=now()))
        print(result['winner'],result['ranks'],sha(SELECTION))
    elif action=='regression':
        regression()
