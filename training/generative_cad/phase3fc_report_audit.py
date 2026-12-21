"""Additional public-only concentration and cached model diagnostics."""
import hashlib
from collections import Counter
from pathlib import Path
from huggingface_hub import hf_hub_download
from .phase3fc_import import BASE,REVISION,OUT,DATA,EXPORT,tokenizer_for,read,read_jsonl,sha,save,require
from .phase3f.build import topology_signature,source_signature
from .contract import json_text,strict_json

def main():
    audit=read(OUT/'audit.json')
    tok=tokenizer_for(str(Path(audit['root'])/EXPORT),True)
    result=dict(tokenizer=hashlib.sha256(json_text(dict(chat_template=tok.chat_template,vocabulary=sorted(tok.get_vocab().items()))).encode()).hexdigest())
    require(result['tokenizer']=='3541ab92295fac8b4f105bcd6b99e172c0d9bf61452b84dab6aaa301db31827c','tokenizer release')
    for split in ['train','validation']:
        rows=list(read_jsonl(DATA/(split+'.jsonl')))
        targets=[strict_json(r['messages'][-1]['content']) for r in rows]
        queries=[strict_json(r['messages'][1]['content']) for r in rows]
        top=Counter(map(topology_signature,targets))
        sig=set(map(source_signature,targets))
        tasks={}
        for k in ['generate','modify','repair']:
            answers=[r['messages'][-1]['content'] for r in rows if r['task']==k]
            tasks[k]=[len(answers),len(set(answers))]
        result[split]=dict(skeletons=len(top),top5=[v for _,v in top.most_common(5)],sources=len(sig),
                           same_previous=sum(q.get('design')==t for q,t in zip(queries,targets)),tasks=tasks)
        if split=='train':
            training=set(top)
            train_sig=sig
        else:
            result.update(shared_sources=len(sig & train_sig),shared_skeletons=len(training.intersection(top)),shared_rows=sum(top[k] for k in training))
    def cached(name):
        return Path(hf_hub_download(BASE,name,revision=REVISION,local_files_only=True))
    files=set(read(cached('model.safetensors.index.json'))['weight_map'].values())
    result['base']={name:sha(cached(name)) for name in sorted(files|{'config.json','model.safetensors.index.json'})}
    print(result)
    save(OUT/'structure.json',result)

if __name__=='__main__':
    main()
