"""Change a single extrusion literal on two copies, after all scoring."""
import json,math
from . import run
from .run import R,save,invoke
def main():
    run.setup()
    assert (R/'cq.json').exists()
    for key,old,new in [('sleeve','0.3984','0.47808'),('plate','0.0469','0.05628')]:
        original=R/'cq'/key
        src=(original/'source.py.txt').read_text(encoding='utf8')
        before=json.loads((original/'measurements.json').read_text())
        needle=f'.extrude({old})'
        assert src.count(needle)==1 and before['geometry']
        folder=R/'edits/cq'/key
        folder.mkdir(parents=True,exist_ok=True)
        source=src.replace(needle,f'.extrude({new})')
        (folder/'source.py.txt').write_text(source,encoding='utf8')
        import base64
        r=invoke(folder,dict(mode='cad',source=source))
        blobs={k:base64.b64encode((folder/('model.'+k)).read_bytes()).decode() for k in ['step','stl']}
        r.update(invoke(folder,dict(mode='measure',**blobs,brep_volume=r['brep_volume'],material=[],void=[])))
        r['ratio']=r['volume']/before['volume']
        r['edit_verified']=bool(r['geometry'] and r['step_valid'] and math.isclose(r['ratio'],1.2,rel_tol=.001)
             and all(math.isclose(a,b,abs_tol=.00001) for a,b in zip(r['dimensions'],before['dimensions'][:2]+[float(new)])))
        save(folder/'measurements.json',r)
        print(key,r['edit_verified'],r['dimensions'],r['ratio'])
if __name__=='__main__':main()
