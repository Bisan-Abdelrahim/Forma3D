"""Loopback only. No proxy, no redirects, no credentials."""
import http.client,json,psutil,threading,subprocess,time
from .sandbox import ROOT,save
from .contract import SYSTEM,schema
def request(port,path,payload=None):
    con=http.client.HTTPConnection('127.0.0.1',port,timeout=1200)
    try:
        con.request('GET' if payload is None else 'POST',path,None if payload is None else json.dumps(payload),{'Content-Type':'application/json'})
        r=con.getresponse()
        raw=r.read(2000000)
        if r.status!=200:raise RuntimeError(f'local HTTP {r.status} {raw[:500]!r}')
        return json.loads(raw)
    finally:con.close()

def sample(server):
    v=psutil.virtual_memory()
    m=psutil.Process(server['pid']).memory_info()
    gpu=int(subprocess.check_output(['nvidia-smi','--query-gpu=memory.used','--format=csv,noheader,nounits','-i','0'],text=True,timeout=10).strip())
    return dict(available_mib=round(v.available/2**20),rss_mib=round(m.rss/2**20),gpu_used_mib=gpu,private_commit_mib=round(m.private/2**20),page_faults=m.num_page_faults)
def infer(port,folder,messages,shape,budget):
    server=json.loads((ROOT/f'server-{port}.json').read_text(encoding='utf-8-sig'))
    payload=dict(messages=messages,temperature=.2,seed=404,max_tokens=budget,stream=False,
        chat_template_kwargs=dict(enable_thinking=False),response_format=dict(type='json_object',schema=shape))
    save(folder,'request.json',payload)
    values=[sample(server)]
    stop=threading.Event()
    def watch():
        while not stop.wait(3):values.append(sample(server))
    monitor=threading.Thread(target=watch,daemon=True)
    monitor.start()
    try:
        started=time.perf_counter()
        r=request(port,'/v1/chat/completions',payload)
        elapsed=time.perf_counter()-started
    finally:
        stop.set();monitor.join()
    values.append(sample(server))
    save(folder,'response.json',r)
    choice=r['choices'][0]
    stats=r['usage']
    metrics=dict(latency=elapsed,prompt_tokens=stats['prompt_tokens'],tokens=stats['completion_tokens'],
        decode_tps=r.get('timings',{}).get('predicted_per_second'),end_to_end_tps=stats['completion_tokens']/elapsed,
        rss_mib=max(s['rss_mib'] for s in values),gpu_used_mib=max(s['gpu_used_mib'] for s in values),
        min_available_mib=min(s['available_mib'] for s in values),finish=choice['finish_reason'],samples=values)
    save(folder,'metrics.json',metrics)
    if choice['finish_reason']!='stop' or stats['completion_tokens']>=budget or stats['total_tokens']>server['context'] or r.get('truncated'):
        raise ValueError('incomplete or truncated response, simplify the plan')
    content=choice['message']['content']
    if not content:raise ValueError('empty response')
    return content
FORMAT="""
Return exactly this structure. Replace all placeholders. Use no schema descriptions.
{"purpose":"...", "user_requirements":["..."],"inferred_needs":["..."],"assumptions":["..."],"strategy":"...","checks":["..."],"parameters":[{"name":"identifier","mm":10,"origin":"default"}],"components":[{"id":"identifier","role":"...","steps":["..."]}],"relationships":[],"clarification":""}
Use {"a":"id","b":"id","kind":"near"} etc for each relationship when there are multiple parts. Use concrete functional names. Minimize duplicate parameters and ensure each name is used. Keep each text field short."""
def propose(port,folder,prompt,prior=None,errors=None):
    messages=[dict(role='system',content=SYSTEM+FORMAT),dict(role='user',content=prompt)]
    if errors:
        if prior:messages.append(dict(role='assistant',content=prior[:5200]))
        messages.append(dict(role='user',content=json.dumps(dict(validation_errors=errors,task='Repair the design. Return the complete replacement JSON using only supported commands. Preserve correct features and original user intent.'))))
    return infer(port,folder,messages,schema(),2304)


