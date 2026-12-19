"""Pre-registered public subset and serial local inference."""
import os,sys,subprocess,json
from datetime import datetime, timezone
from .phase3fc_import import OUT,DATA,TOKEN,WEIGHT,BASE,REVISION,ROOT,read,save,require,sha,read_jsonl
from .contract import json_text
from .dataset import write_jsonl

IDS="""bevel_coupon_fixture.modify bridge_wire_exit.generate calibration_wedge_pair.generate
corner_pillar_keyhole.generate dome_shield.generate.feature dovetail_gauge.repair flared_hopper.generate.base
fluted_post.modify.dimension four_seat_countersink.generate hinge_leaf.modify hose_clamp_blank.repair
marker_stand.generate.feature paint_well.generate.feature pedal_display.modify.dimension quarter_turn_sight.generate
roller_scraper.generate.base screw_sorter.repair spring_saddle.modify.dimension vent_panel.generate
double_nose_diagonal_pair_edge_slots.generate filleted_corner_diagonal_pair_raised_lands.repair
round_nose_diagonal_pair_raised_lands.modify scalloped_sides_seat_and_vent_gauging_flag.generate
double_nose_blind_oil_well_gauging_flag.repair""".split()
MODELS=['v1','72','144','216']
PROTOCOL=dict(base=BASE,revision=REVISION,tokenizer=TOKEN,context=1536,completion=640,
              quantization='NF4 double',decode='greedy batch 1',gpu='RTX 3050 Ti Laptop GPU',
              selection='V2 only. Maximize full passes + generation full passes minus 2 per edit or repair dropped beyond one vs V1 per task. Ties: more full passes, then higher min(modify,repair), more replay passes, fewer truncations, earlier step.',
              full='Strict JSON, exact assistant keys, normalized manifest, valid geometry, exact component set under unique mapping, every released primary assertion including preservation and every alternate assertion after one actual parameter change. Truncated outputs fail.',
              binding='Respect requested and retained IDs. Otherwise fix exact IDs, map singleton leftovers or unique local XYZ matches within published tolerance (no rotation guessing); ambiguous or unmatched fail. Override exact parameter ID else unique same type, unit-compatible and same original value. No best-of trials, no source rewriting. Report ID drift separately.',
              sampling='Family-first challenge panel covering all 23 validation families plus one complex repair. Fixed tasks, simple through complex and inherited pilot, assemblies, rotated and parametric parts. No prevalence estimate.')
def inputs(rows):
    # evaluate.generate strips the last message; never send a reference into its process.
    return [dict(sample_id=r['sample_id'],messages=r['messages'][:2]+[dict(role='assistant',content='')]) for r in rows]

def freeze():
    audit=read(OUT/'audit.json')
    rows={r['sample_id']:r for r in read_jsonl(DATA/'validation.jsonl')}
    require(len(rows)==230 and len(set(IDS))==24 and len({rows[k]['family'] for k in IDS})==23,'panel')
    folder=OUT/'dev'
    folder.mkdir()
    write_jsonl(folder/'cases.jsonl',[rows[k] for k in IDS])
    write_jsonl(folder/'prompts.jsonl',inputs([rows[k] for k in IDS]))
    save(folder/'protocol.json',dict(**PROTOCOL,ids=IDS,models=audit['models'],utc=datetime.now(timezone.utc).isoformat(),
         hashes={str(p):sha(p) for p in [folder/'cases.jsonl',folder/'prompts.jsonl',OUT/'audit.json',ROOT/'evaluate.py',ROOT/'contract.py',ROOT/'verification.py',ROOT/'phase3f/checks.py',ROOT/'phase3c/build.py',ROOT/'phase3fc_run.py']}))
    fingerprint=sha(folder/'protocol.json')
    save(folder/'seal.json',dict(sha256=fingerprint))
    print(fingerprint,flush=True)

def infer(folder,label,model,context=1536,dataset=None):
    from pathlib import Path
    adapter=Path(model['path'])
    require(sha(adapter/WEIGHT)==model['sha256'] and sha(adapter/'adapter_config.json')==model['config'],'adapter changed')
    out=folder/(label+'.jsonl')
    require(not out.exists() and not out.with_suffix('.run.json').exists(),'existing run')
    args=[sys.executable,'-B','-m','training.generative_cad.evaluate','generate',str(dataset or folder/'prompts.jsonl'),str(out),
          '--adapter',str(adapter),'--revision',REVISION,'--tokenizer',TOKEN,'--context-limit',str(context),'--max-new-tokens','640','--local-files-only']
    with (folder/(label+'.log')).open('x',encoding='utf8') as log:
        subprocess.run(args,check=True,stdout=log,stderr=subprocess.STDOUT,env={**os.environ,'HF_HUB_OFFLINE':'1','HF_HUB_DISABLE_TELEMETRY':'1','WANDB_DISABLED':'true'})
    meta=read(out.with_suffix('.run.json'))
    require(meta['loaded_revision']==REVISION and PROTOCOL['gpu'] in meta['gpu'] and meta['context_limit']==context and meta['dtype']=='torch.bfloat16','environment')
    results=list(read_jsonl(out))
    require([r['sample_id'] for r in results]==meta['sample_ids'] and all('text' in r for r in results),'incomplete')
    save(folder/(label+'.done.json'),dict(predictions=sha(out),metadata=sha(out.with_suffix('.run.json'))))

def sealed():
    from pathlib import Path
    d=OUT/'dev'
    require(sha(d/'protocol.json')==read(d/'seal.json')['sha256'],'seal')
    plan=read(d/'protocol.json')
    for path,h in plan['hashes'].items():
        require(sha(Path(path))==h,path)
    return plan

if __name__=='__main__':
    if sys.argv[1]=='freeze':
        freeze()
    elif sys.argv[1]=='dev':
        for label in MODELS:
            plan=sealed()
            if not (OUT/'dev'/(label+'.done.json')).exists():
                print('Starting',label,flush=True)
                infer(OUT/'dev',label,plan['models'][label])

