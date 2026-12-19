"""Wire schema, strict local validation and model instructions."""
from pydantic import BaseModel,ConfigDict
from typing import Literal
import re
from .tools import resolve,require

class Strict(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True,allow_inf_nan=False)
class Parameter(Strict):
    name:str
    mm:float
    origin:Literal['default','user']
class Part(Strict):
    id:str
    role:str
    steps:list[str]
class Relationship(Strict):
    a:str
    b:str
    kind:Literal['contact','near','separate','slidex','slidey']
class Design(Strict):
    purpose:str
    user_requirements:list[str]
    inferred_needs:list[str]
    assumptions:list[str]
    strategy:str
    checks:list[str]
    parameters:list[Parameter]
    components:list[Part]
    relationships:list[Relationship]
    clarification:str

def schema():
    s=Design.model_json_schema()
    defs=s.pop('$defs')
    def flat(x):
        if isinstance(x,list):return [flat(v) for v in x]
        if not isinstance(x,dict):return x
        if '$ref' in x:return flat(defs[x['$ref'].split('/')[-1]])
        return {k:flat(v) for k,v in x.items() if k!='title'}
    return flat(s)
def validate(job,request,overrides=None):
    d=Design.model_validate(job)
    require(not d.clarification.strip(),'clarification requested')
    for k in ['user_requirements','inferred_needs','assumptions','checks']:
        require(job[k] and all(v.strip() for v in job[k]),'missing '+k)
    require(d.purpose.strip() and d.strategy.strip() and all(c.role.strip() for c in d.components),'empty design rationale')
    params,parts=job['parameters'],job['components']
    resolve(params,parts,overrides)
    steps=' '.join(s for c in parts for s in c['steps'])
    for p in params:
        require(re.search(r'\b'+re.escape(p['name'])+r'\b',steps),'unused parameter '+p['name'])
        if p['origin']=='user':
            require(any(float(v)==p['mm'] for v in re.findall(r'\d+(?:\.\d+)?',request)),'unsupported user dimension '+p['name'])
    names={c.id for c in d.components}
    seen={d.components[0].id}
    for rel in d.relationships:
        require(rel.a in names and rel.b in names and rel.a!=rel.b,'unknown relationship endpoint')
    for _ in names:
        for r in d.relationships:
            if {r.a,r.b}&seen:seen.update([r.a,r.b])
    require(seen==names,'declare relationships connecting every part')

SYSTEM="""You are an industrial designer. Return a concise, physically coherent editable product as JSON. Use the user's ordinary description. Supply plausible dimensions in millimeters. Distinguish literal user requests from inferred needs, assumptions, strategy and checks. State purpose. No claims of safety. clarification must be "" unless impossible or critical safety/compatibility information is missing. Avoid prose outside JSON.
Use 2 to 7 positive named dimension parameters actually referenced in the steps. Mark origin "default" unless user gave that exact number. Names and component ids are simple unique ASCII identifiers. Keep lists brief. Each component has a functional role and a list of flat command strings. One component per independently movable solid. Each must finish as ONE connected solid. Fuse fixed parts inside one component with overlapping volumes or shared faces. Separate moving components must not intersect. Declare relationships connecting all components. contact means touching, near gap <=5, separate allows separation. slidex or slidey means a can slide horizontally clear of b with initial gap <=3. World XY horizontal, Z up, min Z normally zero.
Exact commands, one per string, SPACE delimited. Each argument is a number, parameter name or compact arithmetic expression (+ - * / parentheses, NO internal spaces). No units, brackets, labels, commas, assignments or Python.
box x y z width depth height   (LOWER LEFT BOTTOM corner, extends in positive X Y Z)
cylinder centerX centerY bottomZ radius height  (vertical)
extrude bottomZ height x1 y1 x2 y2 x3 y3 ...  (closed XY polygon)
First solid initializes component. Each further primitive automatically unions with the current shape. Prefix a primitive with cut_ for subtraction, e.g. cut_box or cut_cylinder. Run cuts after forming stock. Extend through cuts past stock. Leave real wall and floor thickness. No union command.
linear count dx dy dz   (immediately repeats preceding primitive or cut; count INCLUDES original)
circular count centerX centerY centerZ stepDegrees  (same, around vertical axis)
move dx dy dz   (whole component so far)
rotate ax ay az bx by bz degrees   (whole component about line A to B)
fillet radius Z   or chamfer size top   (whole current shape; selector X Y Z for parallel edges, top bottom or all)
Prefer few robust operations. Use correct relative positions. Preserve intended empty spaces. Account for clearances and explicitly requested features. Think through connectivity, cavity depth and exact counts before responding. No more than 75 operations across all parts."""

