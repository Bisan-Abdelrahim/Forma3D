"""Diagnostic only. No changes to frozen measurements."""
import base64,json
from . import run
from .run import R,save,invoke
def main():
    run.setup()
    expected=[4,1,0,1,7,0,0,2,1,5]
    out={}
    for label in ('v1','v2','cq'):
        pairs=[]
        for r,n in zip(json.loads((R/(label+'.json')).read_text(encoding='utf8')),expected,strict=True):
            d=R/label/r['sample_id']
            actual=None
            if r.get('geometry'):
                x=invoke(d,dict(mode='topology',input=base64.b64encode((d/'model.stl').read_bytes()).decode()))
                actual=x['handles']
            pairs.append(dict(sample_id=r['sample_id'],expected=n,observed=actual,match=actual==n))
        out[label]=pairs
        print(label,[p['observed'] for p in pairs],sum(p['match'] for p in pairs),flush=True)
    save(R/'topology.json',out)
if __name__=='__main__':main()
