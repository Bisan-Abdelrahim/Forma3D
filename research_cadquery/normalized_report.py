"""Read-only audit of all four arms. Keep diagnostic data outside original results."""
import csv,statistics,math,base64,json
from .normalize import check,read,P,D,setup,run
def main():
    protocol=check()
    setup()
    cases=run.PLAN['cases']
    original=read(P/'results/topology.json')
    report=[];summary={}
    for label in ('v1','v2','cq','normalized'):
        norm=label=='normalized'
        cq=norm or label=='cq'
        rows=read(D/'scores.json' if norm else P/'results'/(label+'.json'))
        arm=[]
        for i,(c,r) in enumerate(zip(cases,rows,strict=True)):
            key=c['sample_id']
            assert key==r['sample_id']
            folder=(D if norm else P/'results'/label)/key
            topo=original['cq' if norm else label][i]
            handles=r.get('handles') if norm else topo['observed']
            stl=bool(r.get('geometry'))
            if not stl and cq and (folder/'model.stl').exists():
                audit=D/'mesh_audit'/label/key
                audit.mkdir(parents=True,exist_ok=True)
                stl=run.invoke(audit,dict(mode='measure',stl=base64.b64encode((folder/'model.stl').read_bytes()).decode(),material=[],void=[]))['geometry']
            dims=r.get('dimensions',[])
            diff=[x-y for x,y in zip(dims,c['dimensions'])]
            if norm:
                assert r['prompt']=="### Instruction:\n"+read(D/'panel.json')['cases'][i]['instruction']+"\n\n### Response:\n"
                if r.get('native_volume') and r['geometry']:
                    assert math.isclose(r['native_volume']*protocol['factors'][key]['mm_per_unit']**3,r['brep_volume'],rel_tol=1e-5)
            flags={k:bool(r.get(k)) for k in ['extracted','executed','geometry','size','features','volume_ok','full','hit_token_limit']}
            assert flags['full']==(all(flags[k] for k in ('executed','geometry','size','features','volume_ok')) and not flags['hit_token_limit'])
            entry=dict(case=key,model=label,**flags,stl_valid=stl,step_valid=bool(r.get('step_valid')) if cq else None,
                stl_written=(folder/'model.stl').exists(),step_written=(folder/'model.step').exists(),handles=handles,expected_handles=topo['expected'],
                target_xyz=c['dimensions'],measured_xyz=[round(x,5) for x in dims],error_xyz=[round(x,5) for x in diff],
                failing_points=sum(map(len,r['misses'].values())) if 'misses' in r else None,
                total_points=len(c['material'])+len(c['void']),seconds=round(r['generation_seconds'],4),
                allocated=r['cuda_peak_allocated_bytes'],reserved=r['cuda_peak_reserved_bytes'],error=r.get('error',''))
            arm.append(entry)
        s={k:sum(bool(e[k]) for e in arm) for k in [*flags,'stl_valid','step_valid','step_written','stl_written']}
        if not cq:s['step_valid']=None
        s.update(latency=statistics.median(r['generation_seconds'] for r in rows),allocated=max(e['allocated'] for e in arm),reserved=max(e['reserved'] for e in arm))
        print(label,s)
        report.extend(arm);summary[label]=s
    with (D/'comparison.csv').open('w',newline='',encoding='utf8') as f:
        writer=csv.DictWriter(f,fieldnames=list(report[0]))
        writer.writeheader();writer.writerows(report)
    run.save(D/'comparison.json',dict(summary=summary,results=report))
    lines=['# Physical measurements by case','',
           'D = all extents within tolerance on valid geometry. F = all frozen feature witnesses on valid geometry. V = volume. N/A means no STEP route. GPU figures are peak allocated / reserved in MiB. Dimensions are mm. Links open available previews.','',
           '|Case|Model|XYZ|D|F|V|Full|STL|STEP|Seconds|GPU MiB|','|---|---|---|---|---|---|---|---|---|---:|---:|']
    for c in cases:
        for e in report:
            k=c['sample_id']
            if e['case']!=k:continue
            m=e['model']
            path=(k if m=='normalized' else f'../results/{m}/{k}')+'/model.png'
            name=f'[{k}]({path})' if (D/path).exists() else k
            flags='|'.join('N/A' if e[t] is None else 'yes' if e[t] else 'no' for t in ['size','features','volume_ok','full','stl_valid','step_valid'])
            dims=' × '.join(f'{x:.4f}' for x in e['measured_xyz']) or '—'
            lines.append(f"|{name}|{m}|{dims}|{flags}|{e['seconds']:.2f}|{e['allocated']/2**20:.1f} / {e['reserved']/2**20:.1f}|")
    (D/'cases.md').write_text('\n'.join(lines),encoding='utf8')
if __name__=='__main__':main()
