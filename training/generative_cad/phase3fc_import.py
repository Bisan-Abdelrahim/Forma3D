"""Offline import and audit. No training or model code from the ZIP."""
from pathlib import Path
from collections import Counter
from statistics import mean,median
import hashlib,zipfile,json,shutil,math
from .phase3d.data import BASE, REVISION, TARGETS, ROOT, verify_files
from .phase3e.import_adapter import verify_weights,load_json as read
from .evaluate import token_ids,tokenizer_for
from .dataset import read_jsonl
from .contract import strict_json

REPORT='6f5fbdefed7971c3d21d5acffab8fdc6d59c77ca4835554d0068f37d649e53aa'
PLAN='ddb4c2a82d11cde318167dc50679d86dd97e3d1407d39b22adc63bfb8993ebcf'
COMMIT='684f46867e4eebb8366cf678fd7a2bc12239c707797580d0bc113a8f2489e648'
V1='52298d19561c5a5ca5a452f32eb258c9673bbd59718ae293cecbd6e3bc342275'
OUT=Path('backend/outputs/phase3fc-v1')
ARCHIVE=Path(r'C:\Users\hp\Downloads\forma3d-v2-adapter-and-reports.zip')
EXPORT='forma3d_generative_cad_v2_lora'
DATA=ROOT/'phase3f/full-data'
SFT=ROOT/'phase3f/full-sft'
TOKEN='models/forma3d_stage3_lora'
WEIGHT='adapter_model.safetensors'

def sha(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def require(value,label):
    if not value:
        raise ValueError(label)

def save(path,value):
    with path.open('x',encoding='utf8') as f:
        json.dump(value,f,indent=2,ensure_ascii=False,allow_nan=False,sort_keys=True)

def extract():
    fingerprint=sha(ARCHIVE)
    dest=Path('models')/('v2-3fc-'+fingerprint[:12])
    common='loss.png numerical_warnings.json training_config.json training_metrics.json'.split()
    core=['adapter_config.json',WEIGHT]
    expected=set(common)|{EXPORT+'/'+x for x in common+core+'README.md chat_template.jinja dataset_fingerprints.json gpu_diagnostics.json tokenizer.json tokenizer_config.json'.split()}
    expected.update(f'checkpoints/checkpoint-{n}/{x}' for n in (72,144,216) for x in core+['trainer_state.json'])
    with zipfile.ZipFile(ARCHIVE) as z:
        require(set(z.namelist())==expected and len(z.namelist())==len(expected),'ZIP allowlist')
        require(sum(i.file_size for i in z.infolist())<560*1024**2 and all((i.external_attr>>16)&0o170000 in (0,0o100000) and i.orig_filename==i.filename for i in z.infolist()),'ZIP type/size')
        require(z.testzip() is None,'CRC')
        if not dest.exists():
            dest.mkdir()
            for name in sorted(expected):
                path=dest/name
                path.parent.mkdir(exist_ok=True,parents=True)
                with z.open(name) as src,path.open('xb') as out:
                    shutil.copyfileobj(src,out)
        hashes={}
        for name in sorted(expected):
            path=dest/name
            require(path.resolve().is_relative_to(dest.resolve()),'path')
            with z.open(name) as src:
                hashes[name]=hashlib.file_digest(src,'sha256').hexdigest()
            require(sha(path)==hashes[name],name)
    require(all(hashes[x]==hashes[EXPORT+'/'+x] for x in common),'duplicate reports')
    return dest,dict(zip_sha256=fingerprint,files=hashes,root=str(dest))

def audit():
    dest,result=extract()
    print(result['zip_sha256'],dest,flush=True)
    exp=read(SFT/'v2-experiment.json')
    cfg=read(dest/'training_config.json')
    require(sha(DATA/'report.json')==REPORT and sha(SFT/'v2-experiment.json')==PLAN,'release')
    require(cfg['experiment']==exp and exp['base']==BASE and exp['base_revision']==exp['tokenizer_revision']==REVISION,'experiment')
    a=cfg['approval']
    require(a['approved'] is True and a['reviewed_by'] and a['blind_manifest_sha256']==COMMIT and a['dataset_report_sha256']==REPORT and a['experiment_sha256']==PLAN,'approval')
    require(cfg['settings']=={k:v for k,v in exp['trainer'].items() if k not in ('train_context','completion_only_loss','packing')} and cfg['hardware_dtype']=='float16','trainer')
    require(read(dest/EXPORT/'dataset_fingerprints.json')==exp['data_sha256'],'data')
    verify_files()
    for folder,key in [(DATA,'data_sha256'),(SFT,'sft_sha256')]:
        for name,digest in exp[key].items():
            require(sha(folder/name)==digest,name)
    result['approval']=a
    models={'v1':Path('models/forma3d_generative_cad_v1_lora'),**{str(n):dest/f'checkpoints/checkpoint-{n}' for n in (72,144,216)},'export':dest/EXPORT}
    require(sha(models['v1']/WEIGHT)==V1 and sha(models['144']/WEIGHT)==sha(models['export']/WEIGHT),'weights mismatch')
    metrics=read(dest/'training_metrics.json')
    require(read(dest/'numerical_warnings.json')==dict(nonfinite_metrics=[],invalid_losses=[],invalid_lora_weights=[]),'warnings')
    train=[i for i in metrics['log'] if 'loss' in i]
    ev=[i for i in metrics['log'] if 'eval_loss' in i]
    require([i['step'] for i in train]==list(range(1,217)) and [i['step'] for i in ev]==[72,144,216],'logs')
    require(all(math.isfinite(v) for i in metrics['log'] for v in i.values() if isinstance(v,float)) and all(i['loss']>=0 for i in train),'nonfinite')
    result['epochs']=[]
    for i,e in enumerate(ev):
        n=e['step']
        state=read(models[str(n)]/'trainer_state.json')
        require(state['global_step']==n and state['log_history']==metrics['log'][:len(state['log_history'])],f'state {n}')
        losses=[r['loss'] for r in train[n-72:n]]
        result['epochs'].append(dict(step=n,mean=mean(losses),median=median(losses),last=losses[-1],eval=e['eval_loss']))
    result['mean_loss']=mean(i['loss'] for i in train)
    require(abs(result['mean_loss']-metrics['trainer_metrics']['train_loss'])<1e-6 and metrics['optimizer_step']==216 and metrics['best_checkpoint'].endswith('checkpoint-144') and min(i['eval_loss'] for i in ev)==metrics['best_validation_loss']==ev[1]['eval_loss'],'aggregate')
    print(result['epochs'],flush=True)
    from transformers import AutoConfig
    config=AutoConfig.from_pretrained(BASE,revision=REVISION,local_files_only=True)
    result['models']={}
    for label,path in models.items():
        c=read(path/'adapter_config.json')
        require(c['revision']==REVISION and c['base_model_name_or_path']==BASE and c['r']==16 and c['lora_alpha']==32 and c['lora_dropout']==.05 and set(c['target_modules'])==set(TARGETS) and c['bias']=='none' and c['peft_type']=='LORA' and c['task_type']=='CAUSAL_LM' and not any(c.get(k) for k in 'rank_pattern alpha_pattern modules_to_save use_dora use_rslora use_qalora lora_bias target_parameters'.split()),label)
        if label not in ('v1','export'):
            require(c==read(models['export']/'adapter_config.json'),'config mismatch')
        entry=verify_weights(path/WEIGHT,config)
        require(entry['finite_parameters']==cfg['trainable_parameters']==33030144,label)
        result['models'][label]=dict(path=str(path),sha256=sha(path/WEIGHT),config=sha(path/'adapter_config.json'),**entry)
    print(result['models'],flush=True)
    tok=tokenizer_for(str(dest/EXPORT),True)
    ref=tokenizer_for(TOKEN,True)
    require(tok.get_vocab()==ref.get_vocab() and tok.eos_token_id==ref.eos_token_id and (tok.pad_token_id,ref.pad_token_id)==(151643,151654),'tokenizer')
    families=set()
    ids=set()
    for split,count in [('train',575),('validation',230)]:
        rows=list(read_jsonl(DATA/(split+'.jsonl')))
        masks=list(read_jsonl(SFT/(split+'.masked.jsonl')))
        fam=Counter(r['family'] for r in rows)
        require(len(rows)==len(masks)==count and not families.intersection(fam),'split')
        families.update(fam)
        prefixes=set()
        answers=Counter()
        sizes=[]
        for row,m in zip(rows,masks):
            msg=row['messages']
            require(row['split']==split and row['sample_id']==m['sample_id'] and row['sample_id'] not in ids,'id')
            ids.add(row['sample_id'])
            require([x['role'] for x in msg]==['system','user','assistant'] and set(strict_json(msg[1]['content']))<={'task','instruction','design','execution_feedback','component_ids'} and msg[-1]['content'] not in msg[1]['content'],'target leakage')
            prefix=token_ids(tok,msg[:-1],True)
            seq=token_ids(tok,msg)
            sizes.append(len(seq))
            prefixes.add(tuple(prefix))
            answers[msg[-1]['content']]+=1
            require(seq==m['input_ids']==token_ids(ref,msg) and prefix==seq[:len(prefix)]==token_ids(ref,msg[:-1],True) and tok.eos_token_id in seq[len(prefix):] and m['labels']==[-100]*len(prefix)+seq[len(prefix):] and m['attention_mask']==[1]*len(seq) and len(seq)<=1280,'mask/template')
        result[split]=dict(families=len(fam),top=fam.most_common(5),unique_prompts=len(prefixes),unique_answers=len(answers),tokens=sum(sizes),max_length=max(sizes))
        if split=='train':
            seen=prefixes
            targets=set(answers)
        else:
            require(not seen.intersection(prefixes),'prompt overlap')
            result['shared_targets']=len(targets.intersection(answers))
    print(result['train'],result['validation'])
    OUT.mkdir(exist_ok=True,parents=True)
    save(OUT/'audit.json',result)

if __name__=='__main__':
    audit()

