import unittest,tempfile
from pathlib import Path
from .tools import resolve,calc
from .sandbox import ROOT,export
def plan(steps):
    return dict(parameters=[dict(name='span',mm=30)],components=[dict(id='one',steps=steps)],relationships=[])
class Guard(unittest.TestCase):
    def test_arithmetic(self):self.assertEqual(calc('(width-2)/2',dict(width=10)),4)
    def test_unsafe(self):
        for s in ['__import__("os")','(1).__class__','abs(1)','2**9999','1e333','x','1/0','[0]']:
            with self.assertRaises(Exception):calc(s,{})
    def test_commands(self):
        for s in ['box 0 0 0 1 1 -3','cut_box 1 1 1 1 1 1','open file','box 1 1','cylinder 0 0 0 radius 4']:
            with self.assertRaises(ValueError):resolve([],[]) if not s else resolve(plan([s])['parameters'],plan([s])['components'])
    def test_override(self):
        p=plan(['box 0 0 0 1 1 span'])
        with self.assertRaises(ValueError):resolve(p['parameters'],p['components'],{'height':2})
class Container(unittest.TestCase):
    def run_case(self,job):
        with tempfile.TemporaryDirectory(dir=ROOT) as d:
            out=export(Path(d),job)
            if not out['issues']:self.assertTrue((Path(d)/'model.png').exists())
            return out
    def test_patterns(self):
        job=plan(['box 0 0 0 span span 6','fillet 2 Z','chamfer 0.5 top','cut_cylinder 5 5 -1 1 8','linear 3 6 0 0','cut_cylinder 22 15 -1 1 8','circular 4 15 15 0 90','rotate 0 0 0 0 0 1 90','move 30 0 0'])
        job['components'].append(dict(id='two',steps=['extrude 6 2 0 0 20 0 20 20 0 20']))
        job['relationships']=[dict(a='two',b='one',kind='slidex')]
        r=self.run_case(job)
        self.assertFalse(r['issues'],r)
        self.assertTrue(r['stl_valid'] and r['step_valid'])
    def test_disconnected(self):
        r=self.run_case(plan(['box 0 0 0 2 2 2','box 0 0 5 2 2 2']))
        self.assertIn('solids',str(r['issues']))
    def test_recess(self):
        r=self.run_case(plan(['box 0 0 0 span 30 15','cut_box 2 2 2 span-4 26 15']))
        self.assertFalse(r['issues'],r)
        self.assertEqual(len(r['parts']['one']['recesses']),1)

class SchemaChecks(unittest.TestCase):
    def test_extra(self):
        from .contract import Parameter
        with self.assertRaises(ValueError):Parameter.model_validate(dict(name='a',origin='user',mm=1,code='bad'))
    def test_bad_relationship(self):
        from .contract import validate
        j=plan(['box 0 0 0 span 10 10'])
        j['parameters'][0]['origin']='default'
        j['components'][0]['role']='stock'
        j.update(purpose='test',strategy='block',checks=['width'],user_requirements=['part'],assumptions=['size'],inferred_needs=['flat'],clarification='')
        validate(j,'part')
        j['relationships']=[dict(a='one',b='unknown',kind='near')]
        with self.assertRaises(ValueError):validate(j,'part')
    def test_duplicate(self):
        from .cli import parse
        with self.assertRaisesRegex(ValueError,'duplicate'):parse('{"name":1,"name":2}')
    def test_schema(self):
        from .contract import schema
        self.assertFalse(schema()['additionalProperties'])
        self.assertNotIn('$ref',str(schema()))

class CompletedRun(unittest.TestCase):
    def test_rebuild(self):
        from .cli import OUT,read,digest
        from .features import lower
        b=OUT/'board_radius'
        info=read(b/'input.json')
        src=OUT/info['source']
        self.assertEqual(digest(src),info['sha256'])
        spec=lower(read(src)['choices'][0]['message']['content'],info['prompt'])
        self.assertEqual(spec,read(b/'attempt-0/spec.json'))
        self.assertEqual(read(b/'attempt-0/inspection.json')['parts']['board_001']['curved_edges'],8)
    def test_checks(self):
        from .cli import OUT,read
        from .review import explicit_checks
        for label in ['storage','headphones','weight','board_radius']:
            d=OUT/label
            i=read(d/'result.json')['attempt']
            findings=explicit_checks(read(d/'input.json')['prompt'],read(d/f'attempt-{i}/inspection.json'))
            self.assertEqual(bool(findings),label in ('storage','headphones'))
    def test_regeneration(self):
        from .cli import OUT,read
        for name,dims in [('weight_taller',[60,60,50]),('board_wide',[350,200,20])]:
            v=read(OUT/name/'inspection.json')
            self.assertTrue(v['step_valid'] and v['stl_valid'])
            self.assertEqual(next(iter(v['parts'].values()))['dimensions'],dims)
    def test_limits(self):
        from .cli import OUT,read,DEMOS
        for root in [OUT,ROOT/'outputs']:
            for name,prompt in DEMOS.items():
                d=root/name
                self.assertEqual(prompt,read(d/'input.json')['prompt'])
                self.assertLessEqual(len(list(d.glob('attempt-*'))),3)
                for f in d.glob('attempt-*'):
                    self.assertTrue((f/'validation.json').exists() and (f/'metrics.json').exists())
    def test_feature_guard(self):
        from .features import Feature
        with self.assertRaises(ValueError):Feature.model_validate(dict(op='unsupported',width=5,depth=5,height=2,cx=0,cy=0,bottom=0,count=1,radius=0))
