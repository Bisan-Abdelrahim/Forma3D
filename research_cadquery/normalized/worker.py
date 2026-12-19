"""Container only. Input arrives via stdin. Never import this on the host."""
import os,sys,json,base64,ast,subprocess,math,re
from pathlib import Path
if getattr(os,'getuid',lambda:0)()!=65534 or not Path('/.dockerenv').exists() or set(os.listdir('/sys/class/net'))-{'lo'}:
    raise SystemExit('restricted worker required')
data=json.load(sys.stdin)
root=Path('/tmp/work')
root.mkdir()
os.chdir(root)
Path('stlcq').mkdir()
out={}
def blob(p):
    p=Path(p)
    assert p.is_file() and not p.is_symlink() and p.stat().st_size<=6000000
    return base64.b64encode(p.read_bytes()).decode()
def cad():
    import cadquery as cq
    src=data['source']
    tree=ast.parse(src)
    for node in ast.walk(tree):
        # The native exporter expects its dataset shard subdirectory to exist.
        if isinstance(node,ast.Constant) and isinstance(node.value,str) and re.fullmatch(r'[.]/stlcq/[0-9]{1,12}/[0-9]{1,16}[.]stl',node.value):
            Path(node.value).parent.mkdir(exist_ok=True)
        if isinstance(node,ast.Import):
            assert all(a.name in ('cadquery','math') for a in node.names),'blocked import'
        if isinstance(node,ast.ImportFrom):
            assert node.module in ('cadquery','math') and not node.level,'blocked import'
        if isinstance(node,ast.Attribute):
            assert not node.attr.startswith('_') and node.attr not in ('importers','read','load','save','open'),'blocked attribute'
        if isinstance(node,ast.Name):
            assert not node.id.startswith('_') and node.id not in ('open','exec','eval','compile','globals','type','getattr','setattr'),'blocked name'
        assert not isinstance(node,(ast.While,ast.With,ast.ClassDef,ast.Try,ast.Global)),'blocked syntax'
    scope={'__builtins__':dict(__import__=__import__,range=range,len=len,abs=abs,min=min,max=max,float=float,int=int,zip=zip,enumerate=enumerate,round=round,list=list,tuple=tuple,print=print)}
    exec(compile(tree,'prediction','exec'),scope)
    out['executed']=True
    result=scope['result']
    solid=result.val() if isinstance(result,cq.Workplane) else result
    if isinstance(result,cq.Workplane) and len(result.vals())!=1:
        solid=cq.Compound.makeCompound(result.vals())
    scale=data['inverse']
    assert 0<scale<=1000
    bb=solid.BoundingBox()
    out.update(native_xyz=[bb.xlen,bb.ylen,bb.zlen],native_volume=solid.Volume(),native_valid=solid.isValid())
    if scale!=1:solid=solid.scale(scale)
    out.update(brep_valid=solid.isValid(),solids=len(solid.Solids()),brep_volume=solid.Volume())
    cq.exporters.export(solid,'out.stl',tolerance=.01,angularTolerance=.08)
    out['stl']=blob('out.stl')
    try:
        cq.exporters.export(solid,'out.step')
        out['step']=blob('out.step')
    except Exception as e:out['step_error']=str(e)[:500]

def scad():
    import trimesh as tm,numpy as np
    d=data['design']
    pre=''
    for p in d.get('parameters',[]):
        assert re.fullmatch('[a-zA-Z_][a-zA-Z_0-9]*',p['id'])
        pre+='$forma_'+p['id']+'='+json.dumps(p['value'])+';\n'
    Path('shared.scad').write_text(d.get('source',''))
    parts=[]
    for c in data['parts']:
        if 'module' in c:
            assert re.fullmatch('[a-zA-Z_][a-zA-Z_0-9]*',c['module'])
            src='use <shared.scad>\n'+c['module']+'();'
        else:src=c['source']
        Path('part.scad').write_text(pre+src)
        Path('part.stl').unlink(missing_ok=True)
        p=subprocess.run(['openscad','-o','part.stl','part.scad'],timeout=15,stdout=sys.stderr,stderr=sys.stderr)
        if p.returncode:raise ValueError('OpenSCAD failed')
        m=tm.load_mesh('part.stl')
        t=c.get('transform',{})
        m.apply_transform(tm.transformations.euler_matrix(*np.radians(t.get('rotation',[0,0,0]))))
        m.apply_translation(t.get('translation',[0,0,0]))
        parts.append(m)
    out['executed']=True
    tm.util.concatenate(parts).export('out.stl')
    out['stl']=blob('out.stl')

def measure():
    import numpy as np,trimesh as tm
    import io
    m=tm.load_mesh(io.BytesIO(base64.b64decode(data['stl'])),file_type='stl')
    assert 0<len(m.faces)<120000 and np.isfinite(m.vertices).all()
    m.apply_translation(-m.bounds[0])
    out.update(geometry=bool(m.is_volume and m.body_count==1),dimensions=m.extents.tolist(),volume=float(m.volume),bodies=int(m.body_count),triangles=len(m.faces))
    # Moller-Trumbore ray parity with non-axis-aligned direction
    a,b,c=m.triangles.transpose(1,0,2)
    u,v=b-a,c-a
    direction=np.array([1,.17320508,.082463])
    h=np.cross(direction,v)
    det=(u*h).sum(1)
    ok=abs(det)>1e-10
    a,u,v,h,det=[x[ok] for x in (a,u,v,h,det)]
    def inside(p):
        s=p-a
        q=np.cross(s,u)
        x=(s*h).sum(1)/det
        y=q.dot(direction)/det
        t=(v*q).sum(1)/det
        hits=np.unique(t[(x>=-1e-10)&(y>=-1e-10)&(x+y<=1+1e-10)&(t>1e-8)].round(7))
        return len(hits)%2==1
    out['misses']={k:[p for p in data[k] if inside(p)!=(k=='material')] for k in ['material','void']}
    if data.get('step'):
        import cadquery as cq
        Path('check.step').write_bytes(base64.b64decode(data['step']))
        r=cq.importers.importStep('check.step').val()
        out.update(step_valid=bool(r.isValid() and len(r.Solids())==1 and math.isclose(r.Volume(),data['brep_volume'],rel_tol=1e-5)),step_volume=r.Volume())
    try:
        import matplotlib
        matplotlib.use('Agg')
        from matplotlib import pyplot as plt
        fig=plt.figure(figsize=(4,3))
        ax=fig.add_subplot(projection='3d')
        ax.plot_trisurf(*m.vertices.T.copy(),triangles=m.faces.copy(),color='#75b9de',linewidth=0,antialiased=False)
        ax.set_box_aspect(np.array(m.extents,copy=True))
        ax.set_axis_off()
        fig.savefig('view.png',dpi=110)
        out['png']=blob('view.png')
    except Exception as e:out['preview_error']=str(e)[:300]
try:
    {'cad':cad,'scad':scad,'measure':measure}[data['mode']]()
except Exception as exc:
    out['error']=type(exc).__name__+' '+str(exc)[:1000]
print('\nRESULT='+json.dumps(out,allow_nan=False))



