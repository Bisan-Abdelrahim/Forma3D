"""Single frozen normalized experiment on the existing fixed panel."""
from . import generate,run
from pathlib import Path
import re,sys,json,hashlib,base64
P=Path('research_cadquery')
D=P/'normalized'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def build(key,text):
    # Fixed corpus. All Arabic numerals are lengths. Counts and ratios are words.
    numbers=list(map(float,re.findall(r'\d+(?:\.\d+)?',text)))
    assert len(numbers)==dict(plate=5,sleeve=3,shaft=4,bracket=8,flange=5,box=5,slot=5,pocket=9,derived=1,boss=8)[key]
    span=max(numbers)
    if key=='shaft':span=max(span,numbers[1]+numbers[3])
    if key=='boss':span=max(span,numbers[2]+numbers[4])
    factor=span/.75
    def length(m):return f'{float(m[0])/factor:.8f}'.rstrip('0').rstrip('.')
    prompt=re.sub(r'\d+(?:\.\d+)?',length,text).replace('in millimeters','in normalized units')
    return dict(sample_id=key,instruction=prompt),dict(span_mm=span,mm_per_unit=factor,linear_mm=numbers,grid_mm=factor/128)
def setup():
    run.setup()
    assert run.IMAGE==read(P/'results/verified.json')['image']
    run.P=D
def prepare():
    generate.verify()
    rows=[];factors={}
    for line in (P/'forma.jsonl').read_text().splitlines():
        obj=json.loads(line)
        key=obj['sample_id']
        row,factors[key]=build(key,json.loads(obj['messages'][1]['content'])['instruction'])
        rows.append(row)
    D.mkdir()
    run.save(D/'panel.json',dict(cases=rows))
    src=(P/'worker.py').read_text(encoding='utf-8-sig')
    needle="    out.update(brep_valid="
    assert src.count(needle)==1
    code="""    scale=data['inverse']
    assert 0<scale<=1000
    bb=solid.BoundingBox()
    out.update(native_xyz=[bb.xlen,bb.ylen,bb.zlen],native_volume=solid.Volume(),native_valid=solid.isValid())
    if scale!=1:solid=solid.scale(scale)
"""
    (D/'worker.py').write_text(src.replace(needle,code+needle),encoding='utf8')
    (D/'topology_worker.py').write_bytes((P/'topology_worker.py').read_bytes())
    setup()
    for label,scale in [('mm',1),('normalized',80)]:
        ref=dict(dimensions=[60,40,5],volume=12000,material=[[59,39,4]],void=[[61,20,2]])
        src=f'import cadquery as cq\nresult=cq.Workplane("XY").box({60/scale},{40/scale},{5/scale})'
        folder=D/'controls'/label
        r=run.score(folder,dict(mode='cad',source=src,inverse=scale),ref)
        assert r['full'] and r['step_valid'] and abs(r['step_volume']-12000)<1e-6 and abs(r['volume']-12000)<1e-6,r
        assert 'MILLI' in (folder/'model.step').read_text(errors='replace')
    hashes={str(f):sha(f) for f in [P/'normalize.py',P/'panel.json',P/'forma.jsonl',P/'generate.py',P/'run.py',P/'worker.py',D/'worker.py',D/'panel.json',D/'topology_worker.py',*[P/'results'/(k+'.json') for k in ['cq','v1','v2']]]}
    run.save(D/'protocol.json',dict(image=run.IMAGE,hashes=hashes,factors=factors,
        rule='All numeric lengths divided by longest stated or stacked extent / 0.75. Eight decimals; no prequantization. Counts and fractions unchanged. Uniform inverse on final BRep before physical export. Same scorer, panel, prompt template and decoding as original CQ. One attempt.',
        diagnostic='Report XYZ, volume and witness tests, topology handles and grid size. Neither grid agreement nor rescaling earns partial credit.'))
    (D/'seal.txt').write_text(sha(D/'protocol.json'))
    print(sha(D/'protocol.json'),factors)
def check():
    generate.verify()
    assert sha(D/'protocol.json')==(D/'seal.txt').read_text()
    p=read(D/'protocol.json')
    assert all(sha(Path(f))==h for f,h in p['hashes'].items())
    return p
def score():
    plan=check()
    setup()
    assert run.IMAGE==plan['image']
    rows=[json.loads(l) for l in (D/'cq.jsonl').read_text(encoding='utf8').splitlines()]
    assert len(rows)==10
    for r,c in zip(rows,run.PLAN['cases'],strict=True):
        key=r['sample_id']
        assert key==c['sample_id']
        folder=D/key
        folder.mkdir()
        job=run.extract(folder,'cq',r)
        job['inverse']=plan['factors'][key]['mm_per_unit']
        r.update(run.score(folder,job,c,r['hit_token_limit']))
        if r['geometry']:
            r['handles']=run.invoke(folder,dict(mode='topology',input=base64.b64encode((folder/'model.stl').read_bytes()).decode()))['handles']
        print(key,r.get('dimensions'),r['full'],r.get('error'),flush=True)
    run.save(D/'scores.json',rows)
if __name__=='__main__':
    if sys.argv[1]=='freeze':prepare()
    elif sys.argv[1]=='infer':
        check()
        assert not (D/'cq.jsonl').exists()
        generate.P=D
        generate.cq()
    elif sys.argv[1]=='score':score()
