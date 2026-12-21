from .generate import verify,P
from .run import R,save
from html import escape
from statistics import median
import json
labels=['v1','v2','cq']
keys='extracted executed geometry size volume_ok features full hit_token_limit manifest step_valid'.split()
def main():
    verify()
    cases=json.loads((P/'panel.json').read_text())['cases']
    summary={}
    page=['''<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>Forma3D · Geometry audit</title>
<style>body{background:#f3f6fa;color:#182734;font:16px system-ui;max-width:1240px;margin:4% auto;padding:0 3%}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:16px}section{background:white;padding:16px;border-radius:12px;min-width:0}h2{margin-top:42px}img,aside{width:100%;aspect-ratio:4/3;object-fit:contain}aside{display:grid;place-content:center;background:#f0f2f5}a{color:#14638a}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}b{color:#a03c24}.pass{color:#087441}p{line-height:1.5}small{color:#415363}summary{cursor:pointer}td,th{text-align:left;padding:8px}</style>
<h1>Forma3D · Geometry audit</h1><p>10 frozen requests · 3 models · millimeters. Each view fits its own object. Compare measured XYZ values, not apparent image sizes. A valid solid may still fail design checks.</p>''']
    rows={}
    for label in labels:
        records=json.loads((R/(label+'.json')).read_text(encoding='utf8'))
        assert [r['sample_id'] for r in records]==[c['sample_id'] for c in cases]
        rows[label]=records
        s={k:sum(r.get(k) is True for r in records) for k in keys}
        if label=='cq':del s['manifest']
        else:del s['step_valid']
        s.update(seconds=median(r['generation_seconds'] for r in records),
                 allocated=max(r['cuda_peak_allocated_bytes'] for r in records),reserved=max(r['cuda_peak_reserved_bytes'] for r in records))
        summary[label]=s
        print(label,s)
    save(P/'summary.json',summary)
    page.append('<table><tr><th>Model<th>Full<th>Valid<th>Median<th>Peak reserved')
    for label,s in summary.items():
        page.append(f"<tr><td>{label.upper()}<td>{s['full']}/10<td>{s['geometry']}/10<td>{s['seconds']:.2f}s<td>{s['reserved']/2**30:.2f} GiB")
    page.append('</table>')
    for i,c in enumerate(cases):
        key=c['sample_id']
        page.append(f"<h2>{i+1:02} · {key.title()}</h2><p>{escape(c['instruction'])}</p><p>Expected XYZ {c['dimensions']} mm · {c['volume']:.2f} mm³</p><article>")
        for label in labels:
            r=rows[label][i]
            d=R/label/key
            href=d.relative_to(P).as_posix()
            status='PASS' if r.get('full') else 'FAIL'
            page.append(f'<section><b class="{status.lower()}">{label.upper()} · {status}</b>')
            page.append(f'<img alt="{label} {key}" src="{href}/model.png">' if (d/'model.png').exists() else '<aside>No preview</aside>')
            dims=' × '.join(f'{v:.4g}' for v in r.get('dimensions',[]))
            issues=[k for k in keys[:6] if not r.get(k)]
            page.append(f"<p>{dims+' mm' if dims else 'No dimensions'}<br>{r.get('volume',0):.5g} mm³ measured</p>" if dims else '<p>No measurements</p>')
            page.append(f"<small>{r['generation_seconds']:.2f}s · {r['output_tokens']} tokens · {'cap reached' if r['hit_token_limit'] else 'finished'}</small>")
            page.append('<p>'+escape(r.get('error','') or ('Failed checks — '+', '.join(issues) if issues else 'All geometry checks passed'))+'</p>')
            for file in ['model.stl','model.step','measurements.json','cad.log','scad.log']:
                if (d/file).exists():page.append(f'<a href="{href}/{file}">{file}</a> ')
            page.append('<details><summary>Raw prediction</summary><pre>'+escape(r['text'])+'</pre></details></section>')
        page.append('</article>')
    (P/'gallery.html').write_text('\n'.join(page)+'</html>',encoding='utf8')
if __name__=='__main__':main()
