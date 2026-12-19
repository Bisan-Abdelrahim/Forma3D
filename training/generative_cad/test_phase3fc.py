"""Synthetic, offline, no rendering or model loading."""
import unittest
from .phase3fc_score import roles,remap,parameter,isolated
from .phase3fc_run import inputs,sealed,IDS
from .phase3fc_results import rank

def part(x):
    return dict(mesh=dict(geometry=dict(dimensions_mm=dict(x=x,y=2,z=3))))

def summary(g,m,r,replay=1,truncated=0):
    return dict(tasks=dict(generate=[g],modify=[m],repair=[r]),
                metrics=dict(full=[g+m+r],replay=[replay],truncated=[truncated]))

class Public(unittest.TestCase):
    def test_isolation(self):
        with self.assertRaises(RuntimeError):
            isolated()

    def test_no_target(self):
        messages=[{},dict(content='instruction'),dict(content='answer')]
        self.assertEqual(inputs([dict(sample_id='a',messages=messages)])[0]['messages'],
                         messages[:2]+[dict(role='assistant',content='')])

    def test_panel(self):
        self.assertEqual(sealed()['ids'],IDS)

    def test_binding(self):
        checks=[dict(kind='dimensions',id=k,mm=[x,2,3]) for k,x in [('a',1),('b',4)]]
        self.assertEqual(roles(['a','b'],dict(xx=part(4),yy=part(1)),checks),dict(a='yy',b='xx'))
        self.assertIsNone(roles(['a','b'],dict(xx=part(4),yy=part(4)),checks))
        self.assertIsNone(roles(['a','b'],dict(xx=part(4)),checks))
        checks[0]['mm'][0]=4
        self.assertIsNone(roles(['a','b'],dict(xx=part(4),yy=part(4)),checks))
        self.assertEqual(roles(['a','b'],dict(a=part(4),yy=part(4)),checks),dict(a='a',b='yy'))

    def test_gap(self):
        checks=[dict(id='a',other='b'),dict(ids=['b','a'])]
        self.assertEqual(remap(checks,dict(a='x',b='y')),[dict(id='x',other='y'),dict(ids=['y','x'])])
        self.assertEqual(checks[0]['id'],'a')

    def test_parameter(self):
        p=dict(id='width',type='number',value=5,unit='mm')
        target=dict(parameters=[p])
        alias={**p,'id':'w'}
        self.assertEqual(parameter(target,[alias],'width'),alias)
        self.assertIsNone(parameter(target,[alias,{**alias,'id':'h'}],'width'))
        self.assertIsNone(parameter(target,[{**alias,'unit':'cm'}],'width'))
        self.assertEqual(parameter(target,[alias,p],'width'),p)

    def test_selection(self):
        v=summary(2,5,4)
        self.assertEqual(rank(summary(4,3,2),v,72)[0],9)
        self.assertGreater(rank(summary(3,4,4),v,144),rank(v,v,72))
        self.assertGreater(rank(v,v,72),rank(v,v,144))
        self.assertGreater(rank(summary(2,5,4,2),v,216),rank(v,v,72))

class SyntheticOwnerChecks(unittest.TestCase):
    def test_prompt(self):
        from .phase3fc_private import prompt
        from .contract import strict_json
        r=dict(sample_id='x',instruction='request',task='generate',assertions='SECRET',target='SECRET',
               alternative='SECRET',expected_repair_failure='SECRET',previous='SECRET')
        p=prompt(r)
        self.assertNotIn('SECRET',str(p))
        r.update(task='repair',previous=dict(name='part',source='',components=[],parameters=[]))
        p=prompt(r)
        self.assertNotIn('SECRET',str(p))
        self.assertEqual(strict_json(p['messages'][1]['content'])['design'],r['previous'])
        self.assertEqual(p['messages'][-1]['content'],'')

    def test_thresholds(self):
        from .phase3fc_private import criteria
        def run(g,m,r):
            a=summary(g,m,r,27)
            a['metrics'].update(assembly=[7],json=[36],manifest=[36],geometry=[36])
            a.update(allocated=2**32,reserved=2**32,latency=10)
            return a
        a,b=run(5,6,6),run(9,5,5)
        b['latency']=12
        self.assertTrue(all(criteria(a,b).values()))
        self.assertFalse(criteria(a,run(8,5,5))['percentage_points'])
        self.assertFalse(criteria(a,run(10,4,6))['modify'])
        b['latency']=12.01
        b['metrics']['json']=[35]
        b['metrics']['assembly']=[5]
        b['metrics']['replay']=[25]
        b['reserved']+=1
        for key in ('json','latency','assembly','replay','memory'):
            self.assertFalse(criteria(a,b)[key])

    def test_separation(self):
        from .phase3fc_private import separate,REPO
        with self.assertRaises(ValueError):
            separate(REPO/'synthetic',REPO/'output')

    def test_selection_lock(self):
        from .phase3fc_private import LOCK
        from .phase3fc_results import SELECTION,sha,selected
        self.assertEqual(sha(SELECTION),LOCK)
        self.assertTrue(selected()['path'].endswith('checkpoint-216'))
