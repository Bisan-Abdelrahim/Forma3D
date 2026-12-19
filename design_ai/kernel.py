"""Trusted CadQuery implementation for use in the isolated worker only."""
import cadquery as cq

def build(params,components,overrides=None):
    plans=resolve(params,components,overrides)
    parts={}
    for name,steps in plans.items():
        body=None
        previous=None
        for i,(op,v,sel) in enumerate(steps):
            try:
                k=op.removeprefix('cut_')
                if k=='box':
                    obj=cq.Workplane('XY').box(*v[3:],centered=False).translate(tuple(v[:3]))
                elif k=='cylinder':
                    obj=cq.Workplane('XY').circle(v[3]).extrude(v[4]).translate(tuple(v[:3]))
                elif k=='extrude':
                    points=list(zip(v[2::2],v[3::2]))
                    if points[-1]==points[0]:points.pop()
                    obj=cq.Workplane('XY',origin=(0,0,v[0])).polyline(points).close().extrude(v[1])
                elif k=='move':
                    body=body.translate(tuple(v))
                    continue
                elif k=='rotate':
                    body=body.rotate(tuple(v[:3]),tuple(v[3:6]),v[6])
                    continue
                elif k in ('fillet','chamfer'):
                    edges=body.edges() if sel=='all' else body.faces('>Z' if sel=='top' else '<Z').edges() if sel in ('top','bottom') else body.edges('|'+sel)
                    body=edges.fillet(v[0]) if k=='fillet' else edges.chamfer(v[0])
                    continue
                elif k in ('linear','circular'):
                    for j in range(1,int(v[0])):
                        if k=='linear':obj=previous.translate(tuple(a*j for a in v[1:]))
                        else:obj=previous.rotate(tuple(v[1:4]),(v[1],v[2],v[3]+1),j*v[4])
                        body=body.cut(obj) if lastcut else body.union(obj)
                    continue
                else:raise ValueError(k)
                previous=obj
                lastcut=op.startswith('cut_')
                body=obj if body is None else body.cut(obj) if lastcut else body.union(obj)
            except Exception as e:
                raise ValueError(f'{name} step {i+1} {op}: {e}') from e
        solids=body.solids().vals()
        require(len(solids)==1,f'{name} has {len(solids)} solids, must be one connected solid')
        s=solids[0]
        require(s.isValid() and s.Volume()>.001,f'invalid solid {name}')
        parts[name]=s
    return parts

