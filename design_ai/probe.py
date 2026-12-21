"""Fixed short schema and local inference smoke check."""
from .service import infer,request
from .sandbox import ROOT
import argparse,json
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--port',type=int,default=8193)
    p.add_argument('name')
    a=p.parse_args()
    folder=ROOT/'measurements'/a.name
    folder.mkdir(parents=True)
    print(request(a.port,'/health'),flush=True)
    data=infer(a.port,folder,[dict(role='user',content='Give a short list of eight common material properties for an everyday object, with one short explanation each. Return a JSON object with a properties array of strings.')],
        dict(type='object',properties=dict(properties=dict(type='array',items=dict(type='string'),maxItems=8)),required=['properties'],additionalProperties=False),400)
    print(len(json.loads(data)['properties']))
    m=json.loads((folder/'metrics.json').read_text())
    m.pop('samples')
    print(m)
