from .cli import read,save,ROOT,OUT,DEMOS
from .review import explicit_checks
from statistics import median
def audit():
    rows=[]
    for family in ['outputs','products']:
        for f in sorted((ROOT/family).glob('*/attempt-*/metrics.json')):
            r=read(f);d=f.parent;p=d.parent
            v=read(d/'validation.json')
            i=read(d/'inspection.json') if (d/'inspection.json').exists() else {}
            replay=read(d/'replay/inspection.json') if (d/'replay/inspection.json').exists() else {}
            rows.append(dict(planner=family,name=p.name,**{k:r[k] for k in ('latency','tokens','decode_tps','rss_mib','gpu_used_mib','min_available_mib','finish')},
                **v,seconds_cad=i.get('execution_seconds'),seconds_replay=replay.get('execution_seconds'),stl=i.get('stl_valid'),step=i.get('step_valid'),
                dimensions=i.get('dimensions'),extra_checks=explicit_checks(read(p/'input.json')['prompt'],i)))
    save(ROOT,'audit.json',rows)
    for planner in ['outputs','products']:
        trials=[x for x in rows if x['name'] in DEMOS and x['planner']==planner]
        print(planner,len(trials),'median latency/tps, max RSS/GPU, min free',*[round(f(t[k] for t in trials),2) for f,k in [(median,'latency'),(median,'decode_tps'),(max,'rss_mib'),(max,'gpu_used_mib'),(min,'min_available_mib')]])
        for name in DEMOS:
            group=[x for x in trials if x['name']==name]
            last=group[-1]
            print(name,len(group),round(sum(x['latency'] for x in group),1),last['dimensions'],last['stl'],last['step'],round(last['seconds_cad'] or 0,2),last['extra_checks'])
if __name__=='__main__':audit()

