"""Frozen public point-in-solid witnesses. Coordinates relative to bounding box minimum."""
import math,json,hashlib
from pathlib import Path
from training.generative_cad.contract import chat
pi=math.pi
P=Path('research_cadquery')
cases=[]
def add(name,level,description,dims,vol,inside,outside):
    cases.append(dict(sample_id=name,level=level,instruction=description+' All dimensions are in millimeters. Make one solid.',dimensions=dims,volume=vol,material=inside,void=outside))
def holes(points,r,z):
    return [[x+a,y+b,z] for x,y in points for a,b in [(0,0),(r-.4,0),(.0,r-.4),(.4-r,0),(0,.4-r)]]
def rims(points,r,z):
    return [[x+a,y+b,z] for x,y in points for a,b in [(r+.4,0),(0,r+.4),(-r-.4,0),(0,-r-.4)]]
h=[(x,y) for x in (8,52) for y in (8,32)]
add('plate','simple','A rectangular mounting plate 60 along X by 40 along Y, 5 thick in Z. Drill four vertical diameter 6 through holes, each center 8 from both adjacent edges at its corner.',[60,40,5],(2400-36*pi)*5,rims(h,3,2)+[[30,20,2]],holes(h,3,1)+holes(h,3,4))
add('sleeve','simple','A straight cylindrical sleeve standing on the XY plane, outside diameter 30, concentric bore diameter 20 through the full height of 40.',[30,30,40],5000*pi,rims([(15,15)],10,20)+[[28,15,39]],holes([(15,15)],10,1)+holes([(15,15)],10,39))
add('shaft','simple','A vertical stepped solid shaft. The bottom cylinder is diameter 32 and height 12. On top is a coaxial cylinder diameter 18 and height 28.',[32,32,40],pi*(256*12+81*28),[[31,16,11.6],[24.6,16,39],[16,16,5]],[[31,16,12.4],[25.4,16,20]])
add('bracket','intermediate','An L mounting bracket 40 wide along X. The flat foot is 30 deep along Y and 4 thick. A full width 4 thick upright along the rear (+Y) edge reaches an overall height of 32. One vertical diameter 8 through hole in the foot centered 20 from the left and 12 from the front.',[40,30,32],40*(120+112)-64*pi,[[2,28,31],[38,28,31],[2,2,2]]+rims([(20,12)],4,2),[[20,25,6],[20,1,30]]+holes([(20,12)],4,2))
h=[(30+21*math.cos(i*pi/3),30+21*math.sin(i*pi/3)) for i in range(6)]
add('flange','intermediate','A circular flange disk diameter 60 and thickness 8 along Z with a central through bore diameter 20. Six diameter 5 vertical through holes equally spaced on a diameter 42 bolt circle, first on the positive X radius.',[60,60,8],pi*(900-100-37.5)*8,rims(h,2.5,4)+rims([(30,30)],10,4),holes(h,2.5,4)+holes([(30,30)],10,4))
add('box','intermediate','An open top rectangular enclosure with square corners. Outside 50 along X by 36 along Y by 24 high along Z. Four side walls 3 thick and a flat bottom 4 thick.',[50,36,24],50*36*24-44*30*20,[[2.6,18,23],[47.4,18,23],[25,2.6,23],[25,33.4,23],[25,18,3.6]],[[3.4,18,10],[46.6,18,10],[25,3.4,10],[25,32.6,10],[25,18,4.4]])
add('slot','intermediate','A guide block 48 along X, 24 along Y and 12 tall. Cut a centered straight rectangular channel along the entire X length, open at both ends, 8 wide and 5 deep from the top.',[48,24,12],48*(288-40),[[24,12,6.6],[24,7.6,10],[24,16.4,10]],[[1,12,8],[47,12,8],[24,8.4,7.4],[24,15.6,10]])
h=[(10,15),(50,15)]
add('pocket','complex','A 60 X by 30 Y by 10 Z rectangular block. Cut a centered rectangular pocket 20 along X by 12 along Y, depth 4 from the top. Add two vertical diameter 6 through holes on the Y midline at X distances 10 and 50 from the left.',[60,30,10],18000-960-180*pi,rims(h,3,5)+[[30,15,5.6],[19,15,9],[30,8,9]],holes(h,3,4)+[[30,15,6.4],[21,10,9],[39,20,9]])
add('derived','simple','A vertical hollow cylindrical spacer with outer diameter 36. The uniform radial wall is one sixth of the outer diameter. Height equals half the outer diameter. The axial bore goes all the way through.',[36,36,18],3240*pi,rims([(18,18)],12,9),holes([(18,18)],12,1)+holes([(18,18)],12,17))
h=[(x,y) for x in (7,53) for y in (7,33)]
add('boss','complex','A bearing mount with a 60 X by 40 Y by 6 Z rectangular base. Add a centered cylindrical boss diameter 24 rising 14 above the top face. Bore diameter 12 vertically through boss and base. Drill four diameter 4 vertical through holes in the base, one per corner, centers 7 from each adjacent edge.',[60,40,20],14400+pi*(144*14-36*20-16*6),rims(h,2,3)+rims([(30,20)],6,15)+[[41.6,20,19]],holes(h,2,3)+holes([(30,20)],6,3)+holes([(30,20)],6,19)+[[42.4,20,7]])
if __name__=='__main__':
    plan=dict(cases=cases,budget=dict(cq=2048,v1=640,v2=640),context=dict(cq=4096,forma=1536),
              decode='greedy NF4 double BF16 CUDA batch 1',dimensions_mm=.25,volume_relative=.03,
              geometry='single closed connected positive volume solid, translation normalized, fixed XYZ',
              features='every material and void point must match by ray parity, no rescaling',
              full='geometry and dimensions and volume and features, no truncation; manifest reported separately')
    with (P/'panel.json').open('x') as f:json.dump(plan,f,indent=2)
    with (P/'forma.jsonl').open('x') as f:
        for c in cases:f.write(json.dumps(dict(sample_id=c['sample_id'],messages=chat('generate',c['instruction'])+[dict(role='assistant',content='')]))+'\n')
    with (P/'freeze.json').open('x') as f:json.dump({k:hashlib.sha256((P/k).read_bytes()).hexdigest() for k in ['panel.json','forma.jsonl','panel.py']},f)

