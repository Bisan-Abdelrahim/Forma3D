"""Post-score verification, separate artifacts. Only Z height changed."""
import json
from . import run
from .run import R,save,score
def main():
    run.setup()
    assert json.loads((R/'verified.json').read_text())['image']==run.IMAGE
    for label,key,new in [('v1','sleeve',48),('v1','derived',24),('v2','sleeve',48),('v2','plate',7)]:
        d=json.loads((R/label/key/'source.json').read_text())
        c=next(c for c in run.PLAN['cases'] if c['sample_id']==key)
        field='thickness' if key=='plate' else 'height'
        p=next(p for p in d['parameters'] if p['id']==field)
        assert p['min']<=new<=p['max'] and p['value']==c['dimensions'][2]
        factor=new/p['value']
        p['value']=new
        alt=dict(c,dimensions=[*c['dimensions'][:2],new],volume=c['volume']*factor)
        for k in ('void','material'):
            alt[k]=[[x,y,z*factor] for x,y,z in c[k]]
        folder=R/'edits'/label/key
        folder.mkdir(parents=True,exist_ok=True)
        save(folder/'override.json',dict(field=field,value=new,checks=alt,design=d))
        print(label,key,score(folder,dict(mode='scad',design=d,parts=d['components']),alt)['full'])
if __name__=='__main__':main()
