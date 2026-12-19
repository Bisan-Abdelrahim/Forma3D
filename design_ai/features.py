"""Compact dimensional feature schema. Deterministic lowering to primitive tools."""
from typing import Literal
from pydantic import Field
from .contract import Strict
from .tools import require
from .service import infer
import json

class Feature(Strict):
    op:Literal['add','cut','round_box','add_cylinder','cut_cylinder','pockets_x','pockets_y']
    width:float
    depth:float
    height:float
    cx:float
    cy:float
    bottom:float
    radius:float
    count:int
class Body(Strict):
    id:str=Field(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,39}$")
    role:str
    features:list[Feature]=Field(min_length=1,max_length=10)
class Layout(Strict):
    purpose:str
    explicit:str
    inferred:str
    defaults:str
    strategy:str
    checks:str
    bodies:list[Body]=Field(max_length=5)
    relation:Literal['near','separate','contact','slidex','slidey']
    clarification:str
def schema():
    s=Layout.model_json_schema()
    defs=s.pop('$defs')
    def flat(x):
        if isinstance(x,list):return [flat(v) for v in x]
        if not isinstance(x,dict):return x
        if '$ref' in x:return flat(defs[x['$ref'].split('/')[-1]])
        return {k:flat(v) for k,v in x.items() if k!='title'}
    return flat(s)
SYSTEM="""Design the requested functional product in mm using a compact spatial feature list. Output JSON only.
Fields purpose, explicit (literal user requirements), inferred (functional needs), defaults (assumptions), strategy, checks are each ONE short sentence. bodies is a list of {id,role,features}. Use one connected body for all fixed features. Separate bodies ONLY for movable parts. relation is near, contact, separate, slidex or slidey (additional bodies relative to first). clarification is "" unless critical missing information prevents a meaningful design.
Every feature has EXACTLY these numeric fields after op: width,depth,height,cx,cy,bottom,radius,count. All measurements in mm. X right, Y back, Z up. cx,cy are center coordinates, bottom is ABSOLUTE bottom Z. First feature is solid. Start centered at 0,0. Each further add must touch an existing solid with a shared face or overlap it. Use real numbers ONLY. No formulas. Use 1 to 6 features per body where possible.
add = rectangular solid. cut = subtract rectangular volume. round_box = add rectangular solid with rounded vertical corners, set radius. add_cylinder/cut_cylinder = upright cylinder, set radius. A nonzero radius on an initial add also rounds its vertical edges. Use radius 0 otherwise. Set id to a unique short word. count 1 unless repeated cuts.
pockets_x or pockets_y = subtract count equal open rectangular cavities across the given total width by depth envelope with solid 3mm dividers along X or Y. The envelope is the combined INNER cut region. Inset it from stock edges to leave walls. bottom is the remaining floor level. Extend cut above top. For ONE cavity use cut. A through cut starts below and ends above target. Avoid coincident cuts. Leave space for contents. Distinguish contact from overlap. Do not intersect independent parts. No explanations outside fields."""
def ask(port,folder,prompt,prior,errors):
    messages=[dict(role='system',content=SYSTEM),dict(role='user',content=prompt)]
    if errors:
        if prior:messages.append(dict(role='assistant',content=prior[:4800]))
        messages.append(dict(role='user',content=json.dumps(dict(errors=errors,action='Replace entire design. Address measured problems. Keep it compact.'))))
    return infer(port,folder,messages,schema(),2100)
def lower(raw,prompt):
    layout=Layout.model_validate_json(raw)
    if layout.clarification.strip():
        return {'clarification':layout.clarification}
    require(layout.bodies,'empty design')
    parts=[];links=[]
    spans=[0.,0.,0.]
    for b in layout.bodies:
        for f in b.features:
            if f.op in ('add','round_box','add_cylinder'):
                w,d=(2*f.radius,2*f.radius) if f.op=='add_cylinder' else (f.width,f.depth)
                spans=[max(a,v) for a,v in zip(spans,[w,d,f.bottom+f.height])]
    require(min(spans)>0,'need positive stock sizes')
    keys=['width','depth','height']
    def dim(i,n):
        if n==0:return '0'
        if n==spans[i]:return keys[i]
        return f'{keys[i]}*{n:.8g}/{spans[i]:.8g}'
    for j,b in enumerate(layout.bodies):
        steps=[]
        if j:links.append(dict(a=b.id,b=layout.bodies[0].id,kind=layout.relation))
        for f in b.features:
            op=f.op
            w,d,h,x,y,z,r,n=f.width,f.depth,f.height,f.cx,f.cy,f.bottom,f.radius,f.count
            require(all(-3000<=a<=3000 for a in [x,y,z]) and .05<=h<=3000,'coordinate or height limit')
            require(1<=n<=16 and (op.startswith('pockets') or n==1),'count must be 1 except pockets')
            if 'cylinder' in op:
                require(0<r<=1500,'invalid radius')
                steps.append(('cut_' if op.startswith('cut') else '')+'cylinder '+' '.join([dim(0,x),dim(1,y),dim(2,z),dim(0,r),dim(2,h)]))
                continue
            require(0<w<=3000 and 0<d<=3000,'box sizes')
            require(op in ('add','round_box') or r==0,'unsupported radius on rectangular cut')
            cut=op=='cut' or op.startswith('pockets')
            dx=(w+3)/n if op=='pockets_x' else 0
            dy=(d+3)/n if op=='pockets_y' else 0
            args=[dim(0,x-w/2),dim(1,y-d/2),dim(2,z),dim(0,dx-3 if dx else w),dim(1,dy-3 if dy else d),dim(2,h)]
            steps.append(('cut_' if cut else '')+'box '+' '.join(args))
            if n>1:steps.append(f'linear {n} {dim(0,dx)} {dim(1,dy)} 0')
            if op=='round_box' or (op=='add' and r!=0):
                require(len(steps)==1,'corner radius requires the first solid')
                require(0<r<min(w,d)/2,'fillet radius must be positive and less than half the smaller span. For a disk use add_cylinder.')
                steps.append(f'fillet {r} Z')
        parts.append(dict(id=b.id,role=b.role,steps=steps))
    params=[dict(name=k,mm=v,origin='default') for k,v in zip(keys,spans) if any(k in s for b in parts for s in b['steps'])]
    return dict(purpose=layout.purpose,user_requirements=[layout.explicit],inferred_needs=[layout.inferred],
        assumptions=[layout.defaults,'Editable stock scales derived from proposed positive spans. Width controls cylinder diameter.'],strategy=layout.strategy,
        checks=[layout.checks],parameters=params,components=parts,relationships=links,clarification='')


