"""Isolated engineering scorer, independent of generation. No candidate source edits."""
from copy import deepcopy
from pathlib import Path
import os,sys
from backend.generative_cad.runner import ScadError
from .contract import MODEL_KEYS, strict_json, normalize
from .dataset import read_jsonl, write_jsonl
from .verification import RenderCache
from .phase3f.checks import validate
from .phase3c.build import SOLIDS, ASSEMBLIES, CASES, rules
from .phase3f import fixtures,recipes

def isolated():
    if getattr(os,'getuid',lambda:None)()!=65534 or not Path('/.dockerenv').exists() or set(os.listdir('/sys/class/net'))-{'lo'}:
        raise RuntimeError('Use the restricted scorer container only')

def exercises():
    items=[*fixtures.SOLIDS,*fixtures.ASSEMBLIES,*fixtures.EXTENSION_SOLIDS]
    for b in range(1,5):
        items.extend(i for i,_,_ in [*recipes.exercises(b),*recipes.independent_exercises(b)])
    return {i.key:i for i in items}

def alternate(row,target,items):
    alt=row['validation']['alternative']
    family=row['family']
    key=row['provenance'].get('recipe',family)
    if key in items:
        return items[key].checks(alt['value'])
    for spec in [*SOLIDS,*ASSEMBLIES]:
        if spec.key==family:
            flag=(len(target['components'])>2 if spec.extra_edit else
                  next(p['value'] for p in target['parameters'] if p['id']=='include_feature'))
            return rules(spec,alt['value'],flag)
    pilot=next(r for r in CASES if r['family']==family)
    return pilot['checks' if row['task']=='modify' else 'modified_checks']

def public_case(row,items):
    query=strict_json(row['messages'][1]['content'])
    target=strict_json(row['messages'][-1]['content'])
    alt=row['validation']['alternative']
    return dict(sample_id=row['sample_id'],task=row['task'],complexity=row['complexity'],
                family=row['family'],target=target,previous=query.get('design'),
                requested=query.get('component_ids') or [],assertions=row['requirements']['assertions'],
                alternative=dict(id=alt['id'],value=alt['value'],assertions=alternate(row,target,items)))

def roles(expected,parts,checks):
    """Reference role -> generated ID. Stop at the second possible perfect matching."""
    if len(expected)!=len(parts):
        return None
    fixed={x:x for x in expected if x in parts}
    remaining=sorted(set(expected)-fixed.keys())
    free=sorted(parts.keys()-fixed.keys())
    if len(remaining)<=1:
        return {**fixed,**dict(zip(remaining,free))}
    dims={r['id']:r for r in checks if r['kind']=='dimensions'}
    def agrees(role,name):
        d=dims.get(role)
        if d is None:
            return False
        xyz=parts[name]['mesh']['geometry']['dimensions_mm'].values()
        return all(abs(x-y)<=d.get('tol',.05) for x,y in zip(xyz,d['mm'],strict=True))
    options={role:[x for x in free if agrees(role,x)] for role in remaining}
    # Uniqueness via bipartite augmenting paths, no factorial enumeration.
    def match(exclude=None):
        used={}
        def assign(role,visited):
            for name in options[role]:
                if (role,name)==exclude or name in visited:
                    continue
                visited.add(name)
                if name not in used or assign(used[name],visited):
                    used[name]=role
                    return True
            return False
        if all(assign(role,set()) for role in remaining):
            return {r:n for n,r in used.items()}
    result=match()
    if not result or any(match(edge) for edge in result.items()):
        return None
    return {**fixed,**result}

def remap(checks,mapping):
    bound=deepcopy(checks)
    for rule in bound:
        for key in ('id','other'):
            if key in rule:
                rule[key]=mapping[rule[key]]
        if 'ids' in rule:
            rule['ids']=[mapping[k] for k in rule['ids']]
    return bound

def parameter(target,params,key):
    exact=next((p for p in params if p['id']==key),None)
    ref=next(p for p in target['parameters'] if p['id']==key)
    if exact is not None:
        return exact if exact['type']==ref['type'] else None
    matches=[p for p in params if p['type']==ref['type'] and p['value']==ref['value']
             and (not ref.get('unit') or not p.get('unit') or p['unit']==ref['unit'])]
    return matches[0] if len(matches)==1 else None

def passed(checks):
    return bool(checks) and all(c['passed'] for c in checks)

def assess(cache,row,p):
    isolated()
    checks=row['assertions']
    expected=next(r['ids'] for r in checks if r['kind']=='components')
    family=row['family']
    prior=row.get('previous')
    target=row['target']
    fail=[]
    result=dict(sample_id=row['sample_id'],task=row['task'],family=family,complexity=row.get('complexity','unrated'),
                json=False,contract=False,manifest=False,execution=False,geometry=False,components=False,
                primary=False,replay=False,full=False,truncated=p['hit_token_limit'],failures=fail,
                assembly=False if len(expected)>1 else None,
                retained=False if any(c['kind']=='unchanged' for c in checks) else None,
                modification_preservation=False if row['task']=='modify' else None)
    if result['truncated']:
        fail.append('token_cap')
    try:
        design=strict_json(p['text'])
        result['json']=True
    except (ValueError,RecursionError):
        fail.append('invalid_json')
        return result
    if not isinstance(design,dict) or design.keys()!=MODEL_KEYS:
        fail.append('assistant_contract')
        return result
    result['contract']=True
    try:
        manifest=normalize(design,family)
        result['manifest']=True
        actual={c['id'] for c in manifest['components']}
        result['id_drift']=actual!=set(expected)
        if len(expected)!=len(actual):
            fail.append('missing_components' if len(actual)<len(expected) else 'extra_components')
        parts={part['id']:part for part in cache.render(manifest)['components']}
        result.update(execution=True,geometry=True)
    except ScadError as error:
        if error.code=='executable_unavailable':
            raise
        if error.code=='invalid_mesh' and result['manifest']:
            result['execution']=True if (error.execution or {}).get('component_id')==manifest['components'][-1]['id'] else None
        fail.append(error.code)
        result['error']=str(error)
        return result
    mapping=roles(expected,parts,checks)
    result['actual_dimensions']={k:v['mesh']['geometry']['dimensions_mm'] for k,v in parts.items()}
    if not mapping:
        fail.append('unresolved_roles')
        return result
    result.update(components=True,binding=mapping)
    ids=set(row.get('requested') or [])
    params=set()
    if prior:
        ids.update({c['id'] for c in prior['components']}.intersection(expected))
        params={c['id'] for c in prior['parameters']}.intersection(c['id'] for c in target['parameters'])
    stable=ids.issubset(parts) and params.issubset(p['id'] for p in design['parameters'])
    if not stable:
        fail.append('requested_or_retained_id_lost')
    before=None
    if row['task']=='modify':
        before={mapping.get(c['id'],c['id']):c for c in cache.render(normalize(prior,family))['components']}
    _,measured=validate(cache,family,design,remap(checks,mapping),before)
    result.update(checks=measured,primary=passed(measured))
    for c in measured:
        if not c['passed']:
            fail.append(c['kind'])
    if result['assembly'] is not None:
        result['assembly']=passed([c for c in measured if c['kind'] in ('components','dimensions','placement','bounds','gap')])
    if result['retained'] is not None:
        result['retained']=passed([c for c in measured if c['kind']=='unchanged'])
    if row['task']=='modify':
        result['modification_preservation']=stable and result['retained'] is not False and passed(measured)
    alt=row['alternative']
    variant=deepcopy(design)
    par=parameter(target,variant['parameters'],alt['id'])
    if par is None or par['value']==alt['value']:
        fail.append('unresolved_or_inert_override')
        return result
    result['override']=dict(role=alt['id'],bound=par['id'],value=alt['value'])
    par['value']=alt['value']
    try:
        new,tests=validate(cache,family,variant,remap(alt['assertions'],mapping),parts)
        changed=any(new[k]['mesh']['geometry']!=parts[k]['mesh']['geometry'] for k in parts)
        result.update(replay_checks=tests,replay=passed(tests) and changed)
        if not result['replay']:
            fail.append('alternate_geometry')
    except ScadError as error:
        if error.code=='executable_unavailable':
            raise
        fail.append('alternate_'+error.code)
    result['full']=stable and result['primary'] and result['replay'] and not result['truncated']
    return result

def main():
    isolated()
    mode,cases,predictions,out=sys.argv[1:]
    rows=list(read_jsonl(Path(cases)))
    if mode!='private':
        items=exercises()
        rows=[public_case(r,items) for r in rows]
    if mode=='control':
        import json
        predicted=[dict(text=json.dumps(r['target']),sample_id=r['sample_id'],hit_token_limit=False) for r in rows]
    else:
        predicted=list(read_jsonl(Path(predictions)))
    cache=RenderCache(6)
    results=[]
    for row,p in zip(rows,predicted,strict=True):
        if row['sample_id']!=p['sample_id']:
            raise ValueError('Unpaired record')
        results.append(assess(cache,row,p))
    write_jsonl(Path(out),results)
    if mode=='control':
        print('Reference failures:',[(r['sample_id'],r['failures']) for r in results if not r['full']])
        if not all(r['full'] for r in results):
            raise ValueError('Reference replay failed')
    print('Scored',len(results))

if __name__=='__main__':
    main()
