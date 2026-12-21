import sys,json,os,hashlib,time
from pathlib import Path
os.environ.update(HF_HUB_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1')
from training.generative_cad.phase3fc_run import infer
P=Path('research_cadquery')
def verify():
    for k,h in json.loads((P/'freeze.json').read_text()).items():
        if hashlib.sha256((P/k).read_bytes()).hexdigest()!=h:raise ValueError(k)
def cq():
    from .verify_weights import check
    check()
    import torch,transformers,bitsandbytes
    from transformers import AutoTokenizer,AutoModelForCausalLM,BitsAndBytesConfig
    base='models/cq-476f6247'
    assert torch.cuda.is_available()
    tok=AutoTokenizer.from_pretrained(base,local_files_only=True)
    q=BitsAndBytesConfig(load_in_4bit=True,bnb_4bit_quant_type='nf4',bnb_4bit_use_double_quant=True,bnb_4bit_compute_dtype=torch.bfloat16)
    m=AutoModelForCausalLM.from_pretrained(base,local_files_only=True,device_map={'':0},quantization_config=q,dtype=torch.bfloat16,use_kernels=False,trust_remote_code=False).eval()
    assert all(p.device.type=='cuda' for p in m.parameters()) and m.is_loaded_in_4bit
    eos=m.generation_config.eos_token_id
    meta=dict(gpu=torch.cuda.get_device_name(),torch=torch.__version__,transformers=transformers.__version__,bnb=bitsandbytes.__version__,eos=eos,revision='476f6247f2f0eb41b15deaf1dae7ace5945c6ecc',config=m.generation_config.to_dict())
    (P/'cq.run.json').write_text(json.dumps(meta,default=str))
    with (P/'cq.jsonl').open('x',encoding='utf8') as f,torch.inference_mode():
        for row in json.loads((P/'panel.json').read_text())['cases']:
            prompt="### Instruction:\n"+row['instruction']+"\n\n### Response:\n"
            inp=tok(prompt,return_tensors='pt').to('cuda')
            n=inp.input_ids.shape[1]
            assert n+2048<=min(4096,m.config.max_position_embeddings)
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            t=time.perf_counter()
            ids=m.generate(**inp,max_new_tokens=2048,do_sample=False)[0,n:]
            torch.cuda.synchronize()
            entry=dict(sample_id=row['sample_id'],generation_seconds=time.perf_counter()-t,input_tokens=n,output_tokens=len(ids),
                       cuda_peak_allocated_bytes=torch.cuda.max_memory_allocated(),cuda_peak_reserved_bytes=torch.cuda.max_memory_reserved(),
                       hit_token_limit=len(ids)==2048 and ids[-1].item() not in (eos if isinstance(eos,list) else [eos]))
            print(entry,flush=True)
            f.write(json.dumps(dict(**entry,prompt=prompt,text=tok.decode(ids,skip_special_tokens=True)))+'\n')
            f.flush()
if __name__=='__main__':
    verify()
    for label in sys.argv[1:]:
        if label=='cq':cq()
        else:
            models=json.loads(Path('backend/outputs/phase3fc-v1/audit.json').read_text())['models']
            infer(P,label,models[{'v1':'v1','v2':'216'}[label]],1536,P/'forma.jsonl')


