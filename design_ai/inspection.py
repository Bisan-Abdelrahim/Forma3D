"""Runs inside container after the trusted numerical and kernel routines."""
import base64,json,os,sys
from pathlib import Path
import numpy as np,trimesh as tm
from scipy import ndimage
from itertools import combinations
from io import BytesIO

def inspect_part(s):
    b=s.BoundingBox()
    dims=[b.xlen,b.ylen,b.zlen]
    require(all(.01<x<=5000 and math.isfinite(x) for x in dims),'invalid extents')
    # Rasterize uppermost triangles to detect independent open recesses.
    vertices,indices=s.tessellate(.03,.15)
    pts=np.array([v.toTuple() for v in vertices])
    z=np.full((120,120),-np.inf)
    pts=(pts-[b.xmin,b.ymin,b.zmin])*[119.99/b.xlen,119.99/b.ylen,1]
    for tri in indices:
        a,p,q=pts[list(tri)]
        u,v=p-a,q-a
        det=u[0]*v[1]-u[1]*v[0]
        if abs(det)<1e-9:continue
        lo=np.maximum(0,np.floor(np.minimum(np.minimum(a,p),q)[:2]).astype(int))
        hi=np.minimum(120,1+np.floor(np.maximum(np.maximum(a,p),q)[:2]).astype(int))
        view=z[lo[0]:hi[0],lo[1]:hi[1]]
        x,y=np.ogrid[lo[0]:hi[0],lo[1]:hi[1]]
        x=x+.5-a[0];y=y+.5-a[1]
        t=(x*v[1]-y*v[0])/det
        w=(u[0]*y-u[1]*x)/det
        np.maximum(view,np.where((t>=-1e-7)&(w>=-1e-7)&(t+w<=1.0000001),a[2]+u[2]*t+v[2]*w,-np.inf),out=view)
    regions=[]
    for level in np.linspace(.08,.96,23)*b.zlen:
        labels,n=ndimage.label(z<level)
        border=set(np.concatenate((labels[0],labels[-1],labels[:,0],labels[:,-1])))
        cells=[]
        for i,sl in enumerate(ndimage.find_objects(labels),1):
            if i in border:continue
            m=z[sl][labels[sl]==i]
            if len(m)<25 or not np.isfinite(m).any():continue
            depth=level-float(np.median(m[np.isfinite(m)]))
            if depth<2:continue
            cells.append([round((sl[j].stop-sl[j].start)*dims[j]/120,2) for j in (0,1)]+[round(depth,2)])
        if cells:regions.append(cells)
    return dict(dimensions=dims,minimum=[b.xmin,b.ymin,b.zmin],volume=s.Volume(),
                levels=regions,recesses=max(regions,key=lambda cells:(len(cells),sum(c[2] for c in cells)),default=[]),
                curved_edges=sum(e.geomType()=='CIRCLE' for e in s.Edges()),
                holes=int(np.sum(~np.isfinite(z[25:95,25:95]))))
def encode(file):
    data=Path(file).read_bytes()
    require(0<len(data)<6000000,'export exceeds size budget')
    return base64.b64encode(data).decode()
def execute(job,out):
    parts=build(job['parameters'],job['components'],job.get('overrides'))
    out['parts']={k:inspect_part(s) for k,s in parts.items()}
    relations=[]
    for a,b in combinations(parts,2):
        x,y=parts[a],parts[b]
        d=x.distance(y)
        clash=x.intersect(y).Volume() if d<.0001 else 0
        relations.append(dict(pair=[a,b],gap=d,overlap=clash))
        if clash>.001:out['issues'].append(f'{a} and {b} intersect by {clash:.3f} cubic mm')
    out['relations']=relations
    for rel in job['relationships']:
        x,y=parts[rel['a']],parts[rel['b']]
        typ=rel['kind']
        d=x.distance(y)
        if typ=='contact' and d>.05:out['issues'].append(f'{rel} gap {d:.4f} mm')
        if typ=='near' and d>5:out['issues'].append(f'{rel} too far {d:.4f} mm')
        if typ.startswith('slide'):
            axis='xy'.index(typ[-1])
            travel=[x.BoundingBox().xlen,x.BoundingBox().ylen][axis]
            clear=False
            for sign in [-1,1]:
                if all(x.translate(tuple(sign*f*travel if i==axis else 0 for i in range(3))).intersect(y).Volume()<.001 for f in (.05,.25,.5,.8,1.1)):
                    clear=True;break
            out['slide_clear']=clear
            if not clear or d>3:out['issues'].append('sliding path blocked or separated by >3 mm')
    result=cq.Compound.makeCompound(list(parts.values()))
    out['dimensions']=[getattr(result.BoundingBox(),k+'len') for k in 'xyz']
    out['volume']=result.Volume()
    cq.exporters.export(result,'model.stl',tolerance=.02,angularTolerance=.12)
    mesh=tm.load_mesh('model.stl')
    out['stl_valid']=bool(mesh.is_volume and np.isfinite(mesh.vertices).all() and math.isclose(mesh.volume,result.Volume(),rel_tol=.02))
    if not out['stl_valid']:out['issues'].append('invalid STL or volume drift')
    out['stl']=encode('model.stl')
    assembly=cq.Assembly()
    for k,v in parts.items():assembly.add(v,name=k)
    assembly.export('model.step')
    loaded=cq.importers.importStep('model.step').solids().vals()
    out['step_valid']=len(loaded)==len(parts) and all(s.isValid() for s in loaded) and math.isclose(sum(s.Volume() for s in loaded),result.Volume(),rel_tol=1e-5)
    if not out['step_valid']:out['issues'].append('STEP roundtrip')
    out['step']=encode('model.step')
    if job.get('mode')=='measure':
        out['checks']=functional(job['case'],parts,out)
        out['issues'].extend(k for k,v in out['checks'].items() if not v)
if __name__=='__main__':
    assert os.getuid()==65534 and Path('/.dockerenv').exists() and set(os.listdir('/sys/class/net'))<={'lo'}
    out={'issues':[]}
    try:execute(json.load(sys.stdin),out)
    except Exception as e:out['issues'].append(type(e).__name__+': '+str(e)[:500])
    print('\nRESULT='+json.dumps(out,allow_nan=False))
