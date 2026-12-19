"""Human-reviewable, repository-original pilot fixtures, never runtime templates."""


def part(key, name, *, source=None, module=None, translation=None, rotation=None):
    result = {"id": key, "name": name, **({"source": source} if source is not None else {"module": module})}
    if translation is not None or rotation is not None:
        result["transform"] = {"translation": translation or [0, 0, 0], "rotation": rotation or [0, 0, 0]}
    return result


def dim(key, *mm):
    return {"kind": "dimensions", "id": key, "mm": list(mm)}


def probe(key, start, end, expected):
    return {"kind": "segment_hits", "id": key, "start": start, "end": end, "expected": expected}


def gap(key, other, axis, mm):
    return {"kind": "gap", "id": key, "other": other, "axis": axis, "mm": mm}


def sample(family, split, category, strategy, instructions, parameter, values, code, dimensions,
           *, parts=None, checks=(), modified_checks=None, review=(), extra_parameters=()):
    label = family.replace("_", " ").capitalize()
    before, after = values
    components = parts or [part(family, label, source=code)]
    def design(value):
        return {"name": label, "source": code if parts else "", "parameters": [
            {"id": parameter, "name": parameter.replace("_", " ").capitalize(), "type": "number",
             "value": value, "unit": "mm", "min": min(before, after), "max": max(before, after)},
            *extra_parameters,
        ], "components": components}
    counts = {"kind": "components", "ids": [component["id"] for component in components]}
    return {
        "family": family, "split": split, "category": category, "strategy": strategy,
        "instructions": instructions, "before": design(before), "after": design(after),
        "checks": [counts, *dimensions(before), *checks],
        "modified_checks": [counts, *dimensions(after), *(checks if modified_checks is None else modified_checks)],
        "manual_review": list(review), "provenance": {
            "origin": "repository-original pilot fixture",
            "license": "CC0-1.0", "source": "training/generative_cad/pilot.py",
        },
    }


CASES = [
    sample("slot_rail", "train", "mounting", "hull_capsules",
           ("Make a 60×16×5 mm slotted rail with two round-ended slots centered at X 16 and 40, Y 8. Expose length and the list of X centers.",
            "مدّد سكة التثبيت إلى 76 مم مع إبقاء سماكة السكة ومواقع الفتحات كما هي."),
           "length", (60, 76),
           """difference(){ cube([$forma_length,16,5]);
for(x=$forma_slot_centers) hull() for(dx=[-4,4]) translate([x+dx,8,-1]) cylinder(h=7,r=2,$fn=32); }""",
           lambda n: [dim("slot_rail", n, 16, 5)],
           checks=[probe("slot_rail", [16,8,-1], [16,8,6], False), probe("slot_rail", [28,8,-1], [28,8,6], True)],
           extra_parameters=[{"id":"slot_centers","name":"Slot X centers","type":"number[]","value":[16,40],"unit":"mm","min":7,"max":53}],
           review=["Fastener fit under load"]),
    sample("angle_gusset", "train", "support", "planar_profile_extrusion",
           ("صمّم دعامة مقطعها حرف L، قاعدتها 32 مم وارتفاعها 26 مم وسماكتها 4 مم، بعرض بثق 18 مم قابل للتعديل.",
            "Increase extrusion width to 24 mm and retain the 32 by 26 mm L profile."),
           "width", (18, 24),
           "linear_extrude($forma_width) polygon([[0,0],[32,0],[32,4],[4,4],[4,26],[0,26]]);",
           lambda n: [dim("angle_gusset", 32, 26, n)]),
    sample("open_enclosure", "train", "enclosure", "offset_cavity_boolean",
           ("Create an open project enclosure, 48×32×20 mm, with 2 mm side walls and a 3 mm floor. Expose height.",
            "ارفع الجدران إلى ارتفاع كلي 28 مم مع بقاء القاعدة 3 مم."),
           "height", (20, 28),
           "difference(){ cube([48,32,$forma_height]); translate([2,2,3]) cube([44,28,$forma_height]); }",
           lambda n: [dim("open_enclosure", 48, 32, n)],
           checks=[probe("open_enclosure", [24,16,4], [24,16,31], False),
                   probe("open_enclosure", [24,16,-1], [24,16,4], True)]),
    sample("taper_nozzle", "train", "rotational", "coaxial_frusta",
           ("صمّم فوهة مخروطية مجوّفة قطرها الخارجي 24 مم عند القاعدة و12 مم عند الطرف. اجعل طولها 24 مم وقابل للتعديل، وأنشئ مساراً نافذاً.",
            "Extend the nozzle to 32 mm, keeping both end diameters and the through bore."),
           "length", (24, 32),
           """$fn=48;
difference(){ cylinder(h=$forma_length,d1=24,d2=12);
translate([0,0,-1]) cylinder(h=$forma_length+2,d1=16,d2=6); }""",
           lambda n: [dim("taper_nozzle", 24, 24, n)],
           checks=[probe("taper_nozzle", [0,0,-2], [0,0,36], False)]),
    sample("hex_key_blank", "train", "polygon", "regular_polygon",
           ("Make a 20 mm corner-to-corner hexagonal key blank, 9 mm tall, with a centered 6 mm round through bore. Expose height and bore profile.",
            "زِد ارتفاع القطعة السداسية إلى 13 مم وبدّل الفتحة الدائرية إلى فتحة مربعة 6×6 مم."),
           "height", (9, 13),
           """difference(){
linear_extrude($forma_height) polygon([for(i=[0:5]) [10*cos(60*i),10*sin(60*i)]]);
if($forma_bore_profile=="square") translate([-3,-3,-1]) cube([6,6,$forma_height+2]);
else translate([0,0,-1]) cylinder(h=$forma_height+2,d=6,$fn=48); }""",
           lambda n: [dim("hex_key_blank", 20, 17.320508, n)],
           checks=[probe("hex_key_blank", [0,0,-2], [0,0,15], False),
                   probe("hex_key_blank", [2.6,2.6,-2], [2.6,2.6,15], True)],
           modified_checks=[probe("hex_key_blank",[2.6,2.6,-2],[2.6,2.6,15],False)],
           extra_parameters=[{"id":"bore_profile","name":"Bore profile","type":"string","value":"round"}]),
    sample("rib_deck", "train", "structural", "intersecting_ribs",
           ("صمّم لوحاً 50×30 مم بسماكة 3 مم وثلاثة أضلاع تقوية متوازية ترتفع إلى 9 مم إجمالاً. أتح تعديل الارتفاع وتعطيل الأضلاع.",
            "Raise the total rib height to 13 mm while preserving the deck footprint and all three ribs."),
           "height", (9, 13),
           "union(){ cube([50,30,3]); if($forma_ribbed) for(y=[4,14,24]) translate([1,y,2]) cube([48,2,$forma_height-2]); }",
           lambda n: [dim("rib_deck", 50, 30, n)],
           checks=[probe("rib_deck", [10,5,4], [10,5,15], True), probe("rib_deck", [10,9,4], [10,9,15], False)],
           extra_parameters=[{"id":"ribbed","name":"Enable ribs","type":"boolean","value":True}]),
    sample("dome_cap", "train", "curved", "sphere_intersection",
           ("Trim a sphere into a dome with a 32 mm diameter flat base and height 10 mm. Keep dome height editable.",
            "اجعل ارتفاع القبة 13 مم مع الإبقاء على قطر قاعدتها 32 مم."),
           "height", (10, 13),
           "intersection(){ sphere(r=16,$fn=96); translate([-16,-16,0]) cube([32,32,$forma_height]); }",
           lambda n: [dim("dome_cap", 32, 32, n)],
           review=["Surface finish and wall thickness for the intended use"]),
    sample("comb_fixture", "train", "pattern", "indexed_teeth",
           ("صمّم مشط محاذاة بقاعدة 36×10×2 مم وستة أسنان بعرض 2 مم كل 6 مم. الارتفاع الإجمالي 12 مم وقابل للتعديل.",
            "Increase the tooth tips to 15 mm above the base datum; retain six teeth and the same pitch."),
           "height", (12, 15),
           "union(){ cube([36,10,2]); for(i=[0:5]) translate([i*6,1,1]) cube([2,8,$forma_height-1]); }",
           lambda n: [dim("comb_fixture", 36, 10, n)],
           checks=[probe("comb_fixture", [31,4,3], [31,4,16], True), probe("comb_fixture", [28,4,3], [28,4,16], False)]),
    sample("split_collar", "train", "clearance", "radial_slit",
           ("Make a split collar, OD 28 mm, ID 18 mm, 8 mm tall, with a 3 mm radial slit toward +X.",
            "زِد طول الطوق على محور Z إلى 12 مم مع الحفاظ على القطرين والشق."),
           "height", (8, 12),
           """$fn=48;
difference(){ cylinder(d=28,h=$forma_height); translate([0,0,-1]) cylinder(d=18,h=$forma_height+2);
translate([0,-1.5,-1]) cube([16,3,$forma_height+2]); }""",
           lambda n: [dim("split_collar", 27.90185, 28, n)],
           checks=[probe("split_collar", [12,0,-1], [12,0,13], False),
                   probe("split_collar", [-12,0,-1], [-12,0,13], True)]),
    sample("slider_pair", "train", "assembly", "independent_interlocking_profiles",
           ("صمّم تجميعة سكة ومنزلق منفصلين. السكة 48×24×8 مم والمنزلق 24×10×5 مم. اعرض القطعتين على بعد 12 مم على محور X بين حدودهما.",
            "Extend the rail to 56 mm. Keep the slider unchanged and the display offset fixed at X=60."),
           "length", (48, 56), "",
           lambda n: [dim("rail", n, 24, 8), dim("slider",24,10,5)],
           parts=[
               part("rail","Rail",source="difference(){ cube([$forma_length,24,8]); translate([-1,6,3]) cube([$forma_length+2,12,6]); }"),
               part("slider","Slider",source="linear_extrude(5) polygon([[0,0],[24,0],[24,8],[22,10],[2,10],[0,8]]);",translation=[60,0,0]),
           ],
           checks=[gap("rail","slider","x",12)],
           modified_checks=[gap("rail","slider","x",4), {"kind":"unchanged","id":"slider"}],
           review=["Sliding fit over its full travel"]),
    sample("spacer_stack", "train", "assembly", "shared_module_bores",
           ("Model a two-part spacer stack with a 16 mm OD, 8 mm through bore, a 6 mm lower spacer and 5 mm cap at Z=18.",
            "غيّر ارتفاع الفاصل السفلي إلى 10 مم واترك الغطاء في الموضع نفسه."),
           "height", (6, 10),
           """module ring(h,od){ difference(){ cylinder(d=od,h=h,$fn=48); translate([0,0,-1]) cylinder(d=8,h=h+2,$fn=48); } }
module lower(){ ring($forma_height,16); } module cap(){ ring(5,16); }""",
           lambda n: [dim("lower",16,16,n), dim("cap",16,16,5)],
           parts=[part("lower","Lower",module="lower"),part("cap","Cap",module="cap",translation=[0,0,18])],
           checks=[gap("lower","cap","z",12),probe("cap",[0,0,16],[0,0,25],False)],
           modified_checks=[gap("lower","cap","z",8),{"kind":"unchanged","id":"cap"}]),
    sample("saddle_bridge", "train", "support", "hull_bridge_cut",
           ("اصنع دعامة جسر بقوس مفتوح في الأسفل، بعرض 38 مم وارتفاع 18 مم وسماكة بثق 12 مم قابلة للتعديل.",
            "Make the bridge 16 mm deep while retaining its arched opening and outside profile."),
           "depth", (12, 16),
           """linear_extrude($forma_depth) difference(){
hull(){ square([38,5]); translate([9,9]) circle(r=9,$fn=40); translate([29,9]) circle(r=9,$fn=40); }
hull(){ translate([8,-2]) square([22,3]); translate([19,4]) circle(r=11,$fn=40); } }""",
           lambda n: [dim("saddle_bridge", 38, 18, n)],
           checks=[probe("saddle_bridge",[19,3,-1],[19,3,18],False)]),
    sample("vent_panel", "validation", "pattern", "staggered_hex_perforation",
           ("Create a 60×34×3 mm vent panel with staggered hexagonal openings centered in a 3-by-2 layout. Expose thickness.",
            "خلّي سماكة لوحة التهوية 5 مم مع الإبقاء على فتحات التهوية الست."),
           "thickness", (3, 5),
           """difference(){ cube([60,34,$forma_thickness]);
for(row=[0:1],column=[0:2]) translate([12+16*column+row*4,10+12*row,-1])
cylinder(r=4,h=$forma_thickness+2,$fn=6); }""",
           lambda n: [dim("vent_panel",60,34,n)],
           checks=[probe("vent_panel",[12,10,-1],[12,10,7],False)]),
    sample("hinge_leaf", "validation", "mechanical", "alternating_knuckles",
           ("صمّم ورقة مفصلة 32 مم طولاً، بعُقَل عند X من 0 إلى 8 و24 إلى 32 مم وثقب محوري مستمر قطره 3 مم. اجعل عرض الورقة 16 مم قابل للتعديل.",
            "Widen the hinge leaf to 20 mm along Y, preserving the two knuckles and the axial bore."),
           "width", (16, 20),
           """difference(){ union(){ translate([0,0,-2]) cube([32,$forma_width,4]);
for(x=[0,24]) translate([x,0,0]) rotate([0,90,0]) cylinder(r=4,h=8,$fn=40); }
translate([-1,0,0]) rotate([0,90,0]) cylinder(r=1.5,h=34,$fn=40); }""",
           lambda n: [dim("hinge_leaf",32,n+4,8)],
           checks=[probe("hinge_leaf",[-1,0,0],[34,0,0],False)],
           review=["Hinge motion with its mating leaf"]),
    sample("twisted_duct", "test", "curved", "twist_extrude",
           ("Make a closed-wall square duct, 16 mm outside and 10 mm clear inside, twisted 30° over 22 mm. Keep length parametric.",
            "زد طول المجرى الملتوي إلى 30 مم مع الحفاظ على الالتواء 30 درجة والفتحة النافذة."),
           "length", (22, 30),
           "linear_extrude(height=$forma_length,twist=30,slices=24) difference(){ square(16,center=true); square(10,center=true); }",
           lambda n: [dim("twisted_duct",21.856406,21.856406,n)],
           checks=[probe("twisted_duct",[0,0,-2],[0,0,32],False)],
           review=["Pressure rating"]),
    sample("revolved_bushing", "test", "rotational", "profile_revolution",
           ("صمّم جلبة مخروطية باستخدام قطاع دوراني، قطر قاعدتها 30 مم وقطرها العلوي 22 مم وثقبها النافذ 14 مم. البداية بطول 18 مم.",
            "Extend the revolved bushing to 25 mm without changing bore or end diameters."),
           "height", (18, 25),
           "rotate_extrude($fn=48) polygon([[7,0],[15,0],[11,$forma_height],[7,$forma_height]]);",
           lambda n: [dim("revolved_bushing",30,30,n)],
           checks=[probe("revolved_bushing",[0,0,-1],[0,0,27],False)]),
    sample("soft_jaw_set", "test", "assembly", "projected_jaw_pair",
           ("Make two separate soft jaws from a 2D profile with a concave grip cut by a 6 mm radius arc. Each spans 24×14 mm, extruded 9 mm. Put the second at X=40, rotated 180° about Z.",
            "زِد عمق بثق الفكين إلى 12 مم مع الحفاظ على الدوران والمواضع."),
           "depth", (9, 12),
           """module shape(){ difference(){ square([24,14]); translate([12,14]) circle(r=6,$fn=48); } }
module jaw_a(){ linear_extrude($forma_depth) shape(); }
module jaw_b(){ linear_extrude($forma_depth) shape(); }""",
           lambda n: [dim("jaw_a",24,14,n),dim("jaw_b",24,14,n)],
           parts=[part("jaw_a","Jaw A",module="jaw_a"),
                  part("jaw_b","Jaw B",module="jaw_b",translation=[40,34,0],rotation=[0,0,180])],
           checks=[gap("jaw_a","jaw_b","y",6)], review=["Actual grip contact and load testing"]),
    sample("lattice_beam", "test", "structural", "sheared_truss_hull",
           ("صمّم عارضة شبكية طولها 54 مم وارتفاعها 18 مم بضلعين أفقيين وثلاث دعامات قطرية. اجعل عمق البثق 6 مم قابلاً للتعديل.",
            "Extrude the same truss to a depth of 10 mm and retain the open bays."),
           "depth", (6, 10),
           """linear_extrude($forma_depth) union(){ square([54,3]); translate([0,15]) square([54,3]);
for(x=[0,18,36]) hull(){ translate([x,1]) square([3,2]); translate([x+15,15]) square([3,2]); } }""",
           lambda n: [dim("lattice_beam",54,18,n)],
           checks=[probe("lattice_beam",[3,12,-1],[3,12,11],False)],
           review=["Buckling and rated load"]),
]

# Authored structural revisions complement numeric parameter changes.
_by_family = {case["family"]: case for case in CASES}
_key = _by_family["hex_key_blank"]
_key["after"]["parameters"][-1] = {**_key["after"]["parameters"][-1], "value": "square"}
_comb = _by_family["comb_fixture"]
_comb["instructions"] = (_comb["instructions"][0],
    "Raise the tips to 15 mm and add a seventh tooth at X=36 mm. Extend the base to 42 mm to support it.")
_comb["after"]["components"] = [part("comb_fixture", "Comb fixture", source=
    "union(){ cube([42,10,2]); for(i=[0:6]) translate([i*6,1,1]) cube([2,8,$forma_height-1]); }")]
_comb["modified_checks"][1:] = [
    dim("comb_fixture",42,10,15),probe("comb_fixture",[37,4,3],[37,4,16],True),
    probe("comb_fixture",[34,4,3],[34,4,16],False),
]
_jaws = _by_family["soft_jaw_set"]
_jaws["instructions"] = (_jaws["instructions"][0],
    "زِد عمق بثق الفكين إلى 12 مم وحرّك الفك الثاني إلى Y=40 مم مع بقاء الدوران كما هو.")
_jaws["after"]["components"] = [
    _jaws["before"]["components"][0],
    part("jaw_b","Jaw B",module="jaw_b",translation=[40,40,0],rotation=[0,0,180]),
]
_jaws["modified_checks"][-1] = gap("jaw_a","jaw_b","y",12)
