"""Docker only. Reconstruct BREP in a fresh process before measuring."""
import cadquery as cq
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.TopAbs import TopAbs_REVERSED


def build(parameters, components, overrides):
    require(1 <= len(components) <= 12, "component count")
    parts = {}
    for i,(name, encoded) in enumerate(components.items()):
        require(NAME.fullmatch(name), "bad component identifier")
        path = Path(str(i)+".brep")
        path.write_bytes(base64.b64decode(encoded, validate=True))
        shape = cq.Shape.importBrep(str(path))
        require(shape.isValid() and len(shape.Solids())==1 and shape.Volume()>0,
                name+" must be one valid solid")
        parts[name] = shape.Solids()[0]
    return parts


def functional(case, parts, out):
    # Geometric proxies, not a physical fit test. Z up, front -Y.
    metrics = out["parts"]
    dims = out["dimensions"]
    w,d,h = dims
    cells = [c for m in metrics.values() for c in m["recesses"]]
    solid = cq.Compound.makeCompound(list(parts.values()))
    bounds = solid.BoundingBox()

    def occupied(x,y,z,a,b,c):
        probe = cq.Solid.makeBox(a,b,c,(bounds.xmin+x,bounds.ymin+y,bounds.zmin+z))
        return solid.intersect(probe).Volume()/(a*b*c)

    if case == 1:
        # Search for a usable phone slot flanked by a lip and backrest.
        checks = {"square back envelope": .8 <= w/h <= 1.25,
                  "long footprint": d >= 1.25*w and occupied(0,0,0,w,d,3)>.45,
                  "phone seating and retention":False}
        if w>=70 and h>=60:
            x=(w-68)/2
            for z in (4,6,8,10,12,15,20):
                for y in range(4,int(min(d-16,130)),4):
                    if (occupied(x,y,z-3,68,10,3)>.55 and occupied(x,y,z,68,10,60)<.001
                        and occupied(x,y-4,z,68,4,5)>.2 and occupied(x,y+10,z+28,68,6,22)>.15):
                        checks["phone seating and retention"]=True
                        return checks
        return checks
    if case == 2:
        checks = {"three usable compartments":len(cells)==3 and all(min(c)>=10 for c in cells),
                  "compact":max(dims)<=250,"lid coverage":False,"guided travel":False}
        if set(parts)=={"body","lid"}:
            lid, body = parts["lid"], parts["body"]
            l,b=lid.BoundingBox(),body.BoundingBox()
            checks["lid coverage"]=(l.zmin>b.zmin+.65*b.zlen and l.zmin<=b.zmax
                and min(l.xmax,b.xmax)-max(l.xmin,b.xmin)>.85*b.xlen
                and min(l.ymax,b.ymax)-max(l.ymin,b.ymin)>.85*b.ylen
                and lid.Volume()>.45*l.xlen*l.ylen*l.zlen)
            def clash(x=0,y=0,z=0):
                return lid.translate((x,y,z)).intersect(body).Volume()>.001
            checks["guided travel"]=(out.get("slide_clear",False) and clash(y=2)
                                     and clash(y=-2) and clash(z=2))
        return checks
    if case == 3:
        base=occupied(0,0,0,w,d,4)
        return {"wide base":min(w,d)>=90 and base>.42,
                "headband support":h>=205 and occupied(0,0,h-20,w,d,20)>.025,
                "earcup clearance":w>=110 and occupied(0,0,h-170,35,d,130)<.01
                and occupied(w-35,0,h-170,35,d,130)<.01,
                "cable passage":any(f.geomType()=="CYLINDER" and
                    f.wrapped.Orientation()==TopAbs_REVERSED and
                    2<=BRepAdaptor_Surface(f.wrapped).Cylinder().Radius()<=7 and
                    BRepAdaptor_Surface(f.wrapped).LastUParameter()-BRepAdaptor_Surface(f.wrapped).FirstUParameter()>3
                    for s in parts.values() for f in s.Faces())}
    if case == 4:
        return {"deep pen pocket":any(min(a,b)>=22 and c>=55 for a,b,c in cells),
                "shallow accessory tray":any(min(a,b)>=35 and max(a,b)>=55 and 5<=c<=35 for a,b,c in cells)}
    if case == 5:
        if set(parts)!={"pot","tray"}:
            return {"independent pot and tray":False}
        p,t = metrics["pot"],metrics["tray"]
        a,b,c=p["dimensions"]
        tray=parts["tray"].BoundingBox()
        pot=parts["pot"].BoundingBox()
        return {"rounded hollow pot":p["curved_edges"]>=2 and .85<a/b<1.18 and
                any(min(x/a,y/b)>.6 and z>.55*c for x,y,z in p["recesses"]),
                "drain passage":p["holes"]>=4,
                "catch basin":t["holes"]==0 and any(x>=.85*a and y>=.85*b and z>=3
                                                    for x,y,z in t["recesses"]),
                "seated over tray":tray.xmin<pot.xmin and tray.xmax>pot.xmax and
                tray.ymin<pot.ymin and tray.ymax>pot.ymax and tray.zmin<pot.zmin<tray.zmax
                and parts["pot"].distance(parts["tray"])<.2}
    return {}
