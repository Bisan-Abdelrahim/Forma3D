"""Checks against the completed run, no model loading or code execution."""
import math,re,unittest
from .normalize import P,D,check,read,build

class Audit(unittest.TestCase):
    def test_seal(self):
        check()
        self.assertEqual((D/'seal.txt').read_text(),'b3286170646127d2a4cf1cad5bab5f3311f20c67c03bf5a82de8e990b3164d20')
    def test_lengths(self):
        plan=check()
        for old,row in zip(read(P/'panel.json')['cases'],read(D/'panel.json')['cases'],strict=True):
            key=row['sample_id']
            entry=plan['factors'][key]
            self.assertEqual(build(key,old['instruction']),(row,entry))
            def tokens(s):return re.findall(r'\d+(?:\.\d+)?',s)
            for a,b in zip(tokens(old['instruction']),tokens(row['instruction']),strict=True):
                self.assertAlmostEqual(float(a),float(b)*entry['mm_per_unit'],places=5)
            self.assertEqual(re.sub(r'\d+(?:\.\d+)?','_',row['instruction']),
                             re.sub(r'\d+(?:\.\d+)?','_',old['instruction']).replace('in millimeters','in normalized units'))
    def test_controls(self):
        for k in ('mm','normalized'):
            r=read(D/'controls'/k/'measurements.json')
            self.assertTrue(r['full'] and r['step_valid'])
            self.assertEqual(r['dimensions'],[60,40,5])
            self.assertAlmostEqual(r['step_volume'],12000)
    def test_physical(self):
        p=check()
        for r in read(D/'scores.json'):
            key=r['sample_id']
            self.assertEqual(r['text'].strip(),(D/key/'source.py.txt').read_text(encoding='utf8'))
            self.assertIn('SI_UNIT(.MILLI.,.METRE.)',(D/key/'model.step').read_text(errors='replace'))
            if r['geometry']:
                self.assertTrue(math.isclose(r['native_volume']*p['factors'][key]['mm_per_unit']**3,r['brep_volume'],rel_tol=1e-5))
    def test_comparison(self):
        rows=read(D/'comparison.json')['results']
        self.assertEqual(len({(r['model'],r['case']) for r in rows}),40)
        for r in rows:
            self.assertEqual(r['full'],all(r[k] for k in ('executed','size','volume_ok','features','geometry')) and not r['hit_token_limit'])
            if r['geometry']:
                self.assertEqual(r['features'],r['failing_points']==0)
                self.assertEqual(r['size'],max(map(abs,r['error_xyz']))<=.25)
    def test_inference(self):
        for key in ('revision','gpu','torch','transformers','bnb','config'):
            self.assertEqual(read(P/'cq.run.json')[key],read(D/'cq.run.json')[key])
        for r in read(D/'scores.json'):
            self.assertLessEqual(r['input_tokens']+2048,4096)
            self.assertLessEqual(r['output_tokens'],2048)

