"""Standalone local product design CLI."""
import sys,json,html,argparse,hashlib,re,time
from pathlib import Path
from .sandbox import ROOT,save,export
from .contract import validate,Design
from .requirements import assess,DEMOS
from .service import propose
from .review import explicit_checks
from .tools import require,resolve
OUT=ROOT/'products'
def read(p):return json.loads(p.read_text(encoding='utf8'))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def parse(s):
    def pairs(items):
        result=dict(items)
        require(len(result)==len(items),'duplicate JSON key')
        return result
    return Design.model_validate(json.loads(s,object_pairs_hook=pairs)).model_dump()
def safe_name(name):
    require(re.fullmatch('[A-Za-z0-9_-]{1,64}',name),'alphanumeric output id')
    return OUT/name
def render(folder,job,prompt,overrides=None):
    overrides=overrides or {}
    validate(job,prompt,overrides)
    work={k:job[k] for k in ['parameters','components','relationships']}
    work['overrides']=overrides
    save(folder,'plan.json',work)
    save(folder,'parameters.json',dict(parameters=job['parameters'],overrides=overrides))
    save(folder,'resolved.json',resolve(work['parameters'],work['components'],overrides))
    r=export(folder,work)
    errors=r['issues']+assess(prompt,work,r)+explicit_checks(prompt,r)
    return r,errors
def regenerate(folder,job,prompt,original,overrides):
    folder.mkdir()
    r,errors=render(folder,job,prompt,overrides)
    if not errors:
        changed=any(abs(r['parts'][k]['volume']-v['volume'])>.001 or any(abs(a-b)>.001 for attr in ['minimum','dimensions'] for a,b in zip(v[attr],r['parts'][k][attr])) for k,v in original['parts'].items())
        if not changed:errors.append('no measurable regeneration')
    save(folder,'validation.json',dict(overrides=overrides,errors=errors,passed=not errors))
    return errors
def choose(job):
    params=job['parameters']
    def priority(p):
        return (p['origin']=='default',bool(re.search('height|width|length|depth',p['name'],re.I)),p['mm'])
    p=max(params,key=priority)
    return {p['name']:round(p['mm']*1.1,4)}
def generate(name,prompt,port,planner="features"):
    require(2<len(prompt)<=1200,'provide a concise English description')
    root=safe_name(name)
    root.mkdir(parents=True)
    save(root,'input.json',dict(prompt=prompt,planner=planner))
    prior=errors=None
    for n in range(3):
        folder=root/f'attempt-{n}'
        folder.mkdir()
        print(name,n,'planning',flush=True)
        issues=[]
        status='failed'
        try:
            if planner=='features':
                from .features import ask,lower
                prior=ask(port,folder,prompt,prior,errors)
                save(folder,'layout.json',json.loads(prior))
                job=lower(prior,prompt)
            else:
                prior=propose(port,folder,prompt,prior,errors)
                job=parse(prior)
            save(folder,'spec.json',job)
            if job['clarification'].strip():
                status='clarification'
                issues=[job['clarification']]
            else:
                r,issues=render(folder,job,prompt)
                if not issues:
                    issues=regenerate(folder/'replay',job,prompt,r,choose(job))
                    if issues:issues=['Parameter replay '+str(choose(job))+': '+s for s in issues]
                    else:status='passed'
        except (ValueError,ArithmeticError,SyntaxError,TypeError,KeyError) as e:
            issues=[str(e)[:1000]]
        errors=issues[:8]
        result=dict(attempt=n,status=status,errors=issues,review='Automatic checks only. Independently review use, dimensions, stability, clearances, strength and manufacturing.')
        save(folder,'validation.json',result)
        save(root,'result.json',result)
        print(name,result,flush=True)
        if status!='failed':break
    gallery()
    return result
def edit(name,version,overrides):
    d=safe_name(name)
    result=read(d/'result.json')
    require(result['status']=='passed','design has not passed')
    f=d/f"attempt-{result['attempt']}"
    require(bool(overrides),'empty edit')
    out=safe_name(version)
    out.parent.mkdir(exist_ok=True)
    errors=regenerate(out,read(f/'spec.json'),read(d/'input.json')['prompt'],read(f/'inspection.json'),overrides)
    print(out,errors)
    if errors:raise SystemExit(1)
def gallery():
    sections=[]
    notes=read(ROOT/'observations.json')
    for file in sorted(OUT.glob('*/result.json')):
        root=file.parent
        if not re.fullmatch('[A-Za-z0-9_-]+',root.name):continue
        r=read(file);f=root/f"attempt-{r['attempt']}"
        path=f.relative_to(ROOT).as_posix()
        prompt=html.escape(read(root/'input.json')['prompt'])
        body=f'<article><small>{html.escape(root.name)} · attempt {r["attempt"]+1}</small><h2>{prompt}</h2>'
        if (f/'model.png').exists():body+=f'<img src="{path}/model.png" alt="Generated geometry">'
        body+=f'<b class="{r["status"]}">Initial automated result · {r["status"].upper()}</b>'
        if root.name in notes:
            body+='<p><strong>Review</strong> — '+html.escape(notes[root.name])+'</p>'
        if r['errors']:body+='<p>'+html.escape(' / '.join(r['errors']))+'</p>'
        if (f/'inspection.json').exists():
            v=read(f/'inspection.json')
            if 'dimensions' in v:body+='<p>'+' × '.join(f'{x:.1f}' for x in v['dimensions'])+' mm</p>'
        for k in ['model.step','model.stl','spec.json','plan.json','parameters.json','design.py.txt','validation.json','metrics.json','replay/model.png','replay/validation.json']:
            if (f/k).exists():body+=f'<a href="{path}/{k}">{k}</a> '
        for trial in sorted(root.glob("attempt-*")):
            links=" ".join(f'<a href="{trial.relative_to(ROOT).as_posix()}/{key}">{key}</a>' for key in ["request.json","response.json","layout.json","validation.json","inspection.json","metrics.json"] if (trial/key).exists())
            body+=f'<details><summary>{trial.name}</summary>{links}</details>'
        sections.append(body+'</article>')
    for file in sorted(OUT.glob('*/validation.json')):
        folder=file.parent
        if not re.fullmatch('[A-Za-z0-9_-]+',folder.name):continue
        v=read(file)
        path=folder.relative_to(ROOT).as_posix()
        sections.append(f'<article><small>Parameter edit</small><h2>{folder.name}</h2><img src="{path}/model.png"><p>{html.escape(str(v.get("overrides")))}</p><a href="{path}/model.step">STEP</a> <a href="{path}/model.stl">STL</a> <a href="{path}/validation.json">Validation</a></article>')
    (ROOT/'products.html').write_text('''<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Forma3D · Local designs</title>
<style>body{background:#eef2f6;color:#21364a;font:16px system-ui;margin:4% auto;max-width:1250px;padding:0 4%}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:18px}article{background:white;padding:22px;border-radius:18px;overflow-wrap:anywhere}img{width:100%;display:block}small{color:#536677;text-transform:uppercase}b{display:block;color:#ae3a25}.passed{color:#147343}h2{font-size:19px}a{display:inline-block;font-size:14px;color:#12669a;margin:5px 7px 0 0}</style><h1>Forma3D · Local designs</h1><p>Qwen3.5-9B / CadQuery · Automatic checks only. Review fit, stability and safety before use. Failed attempts are diagnostic.</p><main>'''+''.join(sections)+'</main></html>',encoding='utf8')
def main():
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['generate','edit','gallery','demo'])
    p.add_argument('--planner',choices=['features','commands'],default='features')
    p.add_argument('--name')
    p.add_argument('--prompt')
    p.add_argument('--output')
    p.add_argument('--set',action='append',default=[])
    p.add_argument('--port',type=int,default=8193)
    a=p.parse_args()
    if a.action=='gallery':gallery()
    elif a.action=='generate':
        if not a.prompt or not a.name:p.error('--name and --prompt required')
        if generate(a.name,a.prompt,a.port,a.planner)['status']!='passed':raise SystemExit(1)
    elif a.action=='edit':
        if not a.output or not a.name:p.error('--name and --output required')
        edit(a.name,a.output,{k:float(v) for k,v in (item.split('=',1) for item in a.set)})
    else:
        OUT.mkdir(exist_ok=True)
        seal=dict(prompts=DEMOS,requirements=digest(ROOT/'requirements.py'),inspector=digest(ROOT/'inspection.py'))
        if (OUT/'protocol.json').exists():require(read(OUT/'protocol.json')==seal,'changed criteria')
        else:save(OUT,'protocol.json',seal)
        for name,prompt in DEMOS.items():
            if (safe_name(name)/'result.json').exists():continue
            generate(name,prompt,a.port,a.planner)
if __name__=='__main__':main()


