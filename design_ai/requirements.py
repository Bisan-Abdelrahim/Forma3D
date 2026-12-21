"""Pre-inference challenge and measured proxies. No CAD construction here."""
import re
DEMOS={
'phone':'I want a square-shaped phone holder with a long base.',
'jewelry':'Create a small jewelry box with three compartments and a sliding lid.',
'headphones':'Design a minimalist headphone stand with a wide base and a place to organize the cable.',
'desk':'Create a modern desk organizer with a compartment for pens and a tray for small accessories.',
'plant':'Design a small plant pot with rounded corners and a separate drainage tray.'}
def assess(prompt,job,r):
    if 'dimensions' not in r:return []
    x,y,z=r['dimensions']
    parts=r['parts']
    cmd=' '.join(s for c in job['components'] for s in c['steps'])
    text=' '.join(c['role']+' '+c['id'] for c in job['components']).lower()+' '+cmd.lower()
    errors=[]
    def need(test,msg):
        if not test:errors.append(msg)
    for k,v in [('wide',x),('deep',y),('tall',z),('high',z)]:
        for n in re.findall(r'(\d+(?:\.\d+)?)\s*mm\s+'+k+r'\b',prompt.lower()):
            need(abs(v-float(n))<=.25,f'{k}: measured {v:.2f}, requested {n} mm')
    cells=[a for p in parts.values() for a in p['recesses']]
    if prompt==DEMOS['phone']:
        need(max(x,y)>=100 and max(x,y)>=min(x,y)*1.2,'long footprint not demonstrated')
        need(min(x,y)>=50 and (z>=35 or cells),'insufficient evidence of a phone support')
        faces=[p['dimensions'] for p in parts.values()]
        for c in job['components']:
            for op,args,_ in resolve_for_review(job,c):
                if op=='box':faces.append(args[3:])
        need(any(min(a,b)>=40 and max(a,b)<=1.15*min(a,b) for dims in faces for a,b in [(dims[0],dims[1]),(dims[0],dims[2]),(dims[1],dims[2])]),'no substantial approximately square face or support')
        need(len(job['components'])>1 or len(job['components'][0]['steps'])>1,'no retaining geometry')
    if prompt==DEMOS['jewelry']:
        need(max(x,y,z)<=350,'not small')
        need(len(cells)==3 and all(min(c[:2])>=12 and c[2]>=4 for c in cells),f'expected three usable recesses, measured {cells}')
        need(len(parts)>=2 and r.get('slide_clear'),'missing independent sliding lid or clear travel')
        need(any(v in cmd for v in ('cut_','linear','extrude')) or cmd.count('box')>=5,'no guide/retention geometry evident')
    if prompt==DEMOS['headphones']:
        need(z>=165 and max(x,y)>=110 and min(x,y)>=60,'insufficient stand height or footprint')
        need('cable' in text or 'cord' in text or 'wire' in text or 'cut_' in text or len(job['components'][0]['steps'])>=4,'missing cable management feature')
        need(sum(len(c['steps']) for c in job['components'])>=3,'no distinct support and cable feature')
    if prompt==DEMOS['desk']:
        deep=[c for p in parts.values() for level in p['levels'] for c in level]
        need(len(cells)>=2,'need separate storage regions')
        need(any(c[2]>=45 and min(c[:2])>=12 for c in deep),f'missing deep pen recess, observed {cells}')
        need(any(c[2]<45 and min(c[:2])>=20 for c in cells),f'missing shallow tray, observed {cells}')
    if prompt==DEMOS['plant']:
        need(len(parts)>=2,'drainage tray must be separate')
        need(max(x,y,z)<=350,'not small')
        need(any(c[2]>=35 for c in cells) and any(c[2]<35 for c in cells),'need a hollow vessel and shallow catch basin')
        need(any(p['curved_edges']>=4 for p in parts.values()) and ('fillet' in cmd or 'cylinder' in cmd),'rounded edges missing')
        need(any(p['holes']>0 and p['dimensions'][2]>35 for p in parts.values()),'no visible drain through vessel')
    return errors
def resolve_for_review(job,c):
    from .tools import resolve
    return resolve(job['parameters'],[c],job.get('overrides'))[c['id']]


