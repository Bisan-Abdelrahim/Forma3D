import unittest,json,hashlib
from .generate import P,verify
from .run import R
from .summary import labels
def read(path):return json.loads(path.read_text(encoding='utf8'))
class Audit(unittest.TestCase):
    def test_freeze(self):
        verify()
        self.assertEqual(hashlib.sha256((P/'panel.json').read_bytes()).hexdigest(),'c7857d018a577141dcbf151d2c3342a6627454e593fdc729fd350dbb0c4a0acf')
    def test_inputs(self):
        panel=read(P/'panel.json')['cases']
        forma=[json.loads(l) for l in (P/'forma.jsonl').read_text().splitlines()]
        self.assertEqual(len(panel),10)
        for c,f,q in zip(panel,forma,read(R/'cq.json'),strict=True):
            self.assertEqual(q['prompt'],"### Instruction:\n"+c['instruction']+"\n\n### Response:\n")
            self.assertEqual(json.loads(f['messages'][1]['content'])['instruction'],c['instruction'])
            self.assertEqual(f['messages'][2]['content'],'')
    def test_controls(self):
        tests=[read(R/'controls'/str(i)/'measurements.json') for i in range(5)]
        self.assertEqual([t['full'] for t in tests],[True,False,False,True,False])
        self.assertTrue(tests[0]['step_valid'])
        self.assertEqual(hashlib.sha256((P/'worker.py').read_bytes()).hexdigest(),read(R/'verified.json')['worker'])
    def test_raw(self):
        for label in labels:
            for raw,r in zip((P/(label+'.jsonl')).read_text(encoding='utf8').splitlines(),read(R/(label+'.json')),strict=True):
                self.assertEqual(json.loads(raw)['text'],r['text'])
                if label=='cq':self.assertEqual((R/label/r['sample_id']/'source.py.txt').read_text(encoding='utf8'),r['text'].strip())
                self.assertLessEqual(r['input_tokens']+r['output_tokens'],4096 if label=='cq' else 1536)
    def test_artifacts(self):
        for label in labels:
            for r in read(R/(label+'.json')):
                folder=R/label/r['sample_id']
                if r.get('geometry'):
                    self.assertTrue(all((folder/('model.'+e)).stat().st_size>0 for e in ('stl','png')))
                if r.get('step_valid'):self.assertTrue((folder/'model.step').is_file())
    def test_scores(self):
        for label in labels:
            for r,t in zip(read(R/(label+'.json')),read(R/'topology.json')[label],strict=True):
                self.assertEqual(bool(r.get('full')),all(r.get(k) for k in ['geometry','features','volume_ok','size','executed']) and not r['hit_token_limit'])
                if r.get('full'):self.assertTrue(t['match'])
    def test_regeneration(self):
        for label in labels:
            edits=list((R/'edits'/label).glob('*/measurements.json'))
            self.assertEqual(len(edits),2)
            for file in edits:self.assertTrue(read(file)['edit_verified' if label=='cq' else 'full'])

