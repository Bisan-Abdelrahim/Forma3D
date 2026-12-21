"""Original reviewed engineering exercises. No runtime object generators."""

from dataclasses import dataclass
from typing import Callable

from ..pilot import dim, part
from .checks import section


@dataclass(frozen=True)
class Exercise:
    key: str
    strategy: str
    prompt: str
    parameter: str
    start: int
    end: int
    design: Callable
    checks: Callable
    defect: Callable
    edit: str = ""
    repair: bool = False
    assumption: str = ""
    complexity: str = "intermediate"


def single(key, strategy, prompt, parameter, start, end, code, size, witness, replace, *,
           edit="", repair=False, assumption="", complexity="intermediate"):
    def design(value):
        source = f"n=$forma_{parameter};\n{code}"
        return {"name": key.replace("_", " ").capitalize(), "source": "",
                "parameters": [{"id": parameter, "name": parameter.replace("_", " ").capitalize(),
                                "type": "number", "unit": "mm", "value": value,
                                "min": min(start, end), "max": max(start, end)}],
                "components": [part(key, key.replace("_", " "), source=source)]}

    def checks(value):
        return [{"kind": "components", "ids": [key]}, dim(key, *size(value)),
                *(section(key, point, result, axis) for axis, point, result in witness(value))]

    def defect(target):
        component = target["components"][0]
        before, after = replace
        if component["source"].count(before) != 1:
            raise ValueError(f"{key}: ambiguous negative fixture mutation")
        component["source"] = component["source"].replace(before, after)

    return Exercise(key, strategy, prompt, parameter, start, end, design, checks, defect,
                    edit, repair, assumption, complexity)


def z(x, y, *depths):
    return ("z", (x, y), depths)


SOLIDS = [
    single("staggered_seed_plate", "interleaved_rows", 
           "Build a 40 mm wide seed sorting plate, 6 mm thick and 62 mm along X. Drill three 4 mm holes along Y=10 at X equal to one quarter, one half and three quarters of the length. Offset a second row at Y=30 by an eighth of the length to the right. Keep the row at Y=30 to three holes.",
           "length",62,78,
           "difference(){cube([n,40,6]);for(i=[1:3])for(row=[0:1])translate([n*(i/4+row/8),10+row*20,-1]) cylinder(d=4,h=8,$fn=36);}",
           lambda n:(n,40,6),
           lambda n:[*(z(n*(i/4+r/8),10+20*r) for i in (1,2,3) for r in (0,1)),z(n/4,30,0,6),z(n/2,20,0,6)],
           ("row/8","row/12"),edit="Extend the plate to 78 mm, preserving the fractional hole positions and all other dimensions.",repair=True),
    single("flush_probe_pocket","blind_stepped_pocket",
           "Make a 38 by 28 mm tool block, initially 14 mm thick. From its top, mill a 10 by 8 mm rectangular pocket centered at [14,12] with a floor 4 mm above the underside. Enlarge the top 2 mm of that pocket to 18 by 14 mm about the same center.",
           "stock",14,19,
           "difference(){cube([38,28,n]);translate([9,8,4])cube([10,8,n]);translate([5,5,n-2])cube([18,14,3]);}",
           lambda n:(38,28,n),lambda n:[z(14,12,0,4),z(7,12,0,n-2),z(22,12,0,n-2),z(26,12,0,n)],
           ("[9,8,4]","[9,8,3]"),repair=True),
    single("pickup_manifold","intersecting_cross_bores",
           "Model a 40 by 28 mm rectangular water pickup manifold, 18 mm thick. Put a blind 6 mm bore from X=0 towards X=28 on Y=14 and mid-height. Join it to a 5 mm inlet from the upper face at X=23, Y=14. Keep the right end closed.",
           "height",18,24,
           "difference(){cube([40,28,n]);translate([-1,14,n/2])rotate([0,90,0])cylinder(h=29,d=6,$fn=48);translate([23,14,n/2])cylinder(h=n,d=5,$fn=48);}",
           lambda n:(40,28,n),lambda n:[("x",(14,n/2),[28,40]),("x",(6,n/2),[0,40]),z(23,14,0,n/2-3),z(32,14,0,n)],
           ("[23,14,n/2]","[33,14,n/2]"),edit="Raise height to 24 mm and keep the longitudinal bore at mid-height, connected to the inlet."),
    single("locating_corner_stop","asymmetric_profile_fence",
           "Make an L-shaped bench stop from a flat polygon. The arms span 52 by 36 mm in XY, the horizontal arm is 11 mm deep in Y and the vertical arm is 9 mm wide in X. Extrude 7 mm. Drill 4 mm mounting holes at [5,28] and [40,6].",
           "span",52,61,
           "difference(){linear_extrude(7)polygon([[0,0],[n,0],[n,11],[9,11],[9,36],[0,36]]);for(p=[[5,28],[40,6]])translate([p[0],p[1],-1])cylinder(d=4,h=9,$fn=40);}",
           lambda n:(n,36,7),lambda n:[z(5,28),z(40,6),z(12,16),z(5,17,0,7),z(30,9,0,7)],
           ("[40,6]","[40,8.5]")),
    single("bridge_wire_exit","nested_external_and_internal_arcs",
           "Create a semicircular section cable cover extruded 30 mm along Y, with its open side on Z=0. Outer radius 20 mm and bore radius 16 mm. Cut a 4 mm circular exit vertically through the crown at Y=12.",
           "length",30,42,
           "difference(){intersection(){difference(){rotate([-90,0,0])cylinder(r=20,h=n,$fn=64);translate([0,-1,0])rotate([-90,0,0])cylinder(r=16,h=n+2,$fn=64);}translate([-20,0,0])cube([40,n,20]);}translate([0,12,14])cylinder(d=4,h=8,$fn=40);}",
           lambda n:(40,n,20),lambda n:[z(0,12),z(0,7,16,20),z(0,24,16,20)],
           ("[0,12,14]","[0,16,14]"),complexity="complex"),
    single("crossed_sleeve_fixture","hex_boss_axis_change",
           "Make a 30 by 24 mm, 4 mm mounting foot. Join a horizontal hexagonal sleeve to it, centered at Y=12 and Z=11, beginning on X=0 and ending at X=30. Sleeve corner diameter 18 mm. Its 6 mm round bore runs along X. Provide one vertical 3 mm foot hole at [8,3].",
           "length",30,37,
           "difference(){union(){cube([n,24,4]);translate([0,12,11])rotate([0,90,0])cylinder(d=18,h=n,$fn=6);}translate([-1,12,11])rotate([0,90,0])cylinder(d=6,h=n+2,$fn=48);translate([8,3,-1])cylinder(d=3,h=6,$fn=36);}",
           lambda n:(n,24,20),lambda n:[("x",(12,11),[]),("x",(12,17),[0,n]),z(8,3),z(13,3,0,4)],
           ("[-1,12,11]","[-1,12,14.5]"),repair=True),
    single("dual_height_cable_seat","dual_radii_material_floor",
           "Make a 46 by 24 mm block standing 18 mm high. Machine two parallel open-topped cable seats along Y with axes at X=11 and 34 mm. Both axes sit on the top plane. Use radii 5 and 8 mm respectively.",
           "height",18,23,
           "difference(){cube([46,24,n]);for(p=[[11,5],[34,8]])translate([p[0],-1,n])rotate([-90,0,0])cylinder(r=p[1],h=26,$fn=64);}",
           lambda n:(46,24,n),lambda n:[z(11,12,0,n-5),z(34,12,0,n-8),z(22,12,0,n)],
           ("[34,8]","[34,6]")),
    single("three_stage_drain_path","angled_drain_by_hull",
           "Make a 36 by 22 mm drainage block, 16 mm high. Form a bore that rises at an angle from [10,11] at the underside to [23,11] at the top. Use diameter 5 mm in horizontal sections, and preserve solid stock at [5,11].",
           "height",16,22,
           "difference(){cube([36,22,n]);hull(){translate([10,11,-1])cylinder(d=5,h=1,$fn=44);translate([23,11,n])cylinder(d=5,h=1,$fn=44);}}",
           lambda n:(36,22,n),lambda n:[z(10,11,(n+1)*2.5/13,n),z(23,11,0,n-(n+1)*2.5/13),z(5,11,0,n)],
           ("[23,11,n]","[26,11,n]"),complexity="complex"),
    single("unequal_tab_plate","asymmetric_union_abutment",
           "I need a 28 by 26 mm inspection plate 5 mm thick. Extend an integral 9 mm tab past its right edge at Y=4; the tab is 8 mm wide. Put a 4 mm round hole halfway along the extension and centered across the tab. Keep the plate datum at the origin.",
           "core_length",28,36,
           "difference(){union(){cube([n,26,5]);translate([n-1,4,0])cube([10,8,5]);}translate([n+4.5,8,-1])cylinder(d=4,h=7,$fn=40);}",
           lambda n:(n+9,26,5),lambda n:[z(n+4.5,8),z(n+4.5,5,0,5),z(n+4.5,17),z(n-2,20,0,5)],
           ("[n+4.5,8,-1]","[n+6.8,8,-1]"),edit="Extend the plate body to 36 mm and move the tab and its bore with the edge."),
    single("four_seat_countersink","corner_analytic_depth",
           "Model a 48 by 32 mm flat keeper, 8 mm thick. Add four 3 mm through mounting holes at 6 mm from both adjacent edges. Enlarge each entry on the top face to 7 mm diameter, tapering to 3 mm diameter over 2 mm depth.",
           "stock",8,11,
           "difference(){cube([48,32,n]);for(x=[6,42])for(y=[6,26]){translate([x,y,-1])cylinder(d=3,h=n+2,$fn=48);translate([x,y,n-2])cylinder(d1=3,d2=7,h=2,$fn=48);}}",
           lambda n:(48,32,n),lambda n:[*(z(x,y) for x in (6,42) for y in (6,26)),*(z(x+2.5,y,0,n-1) for x in (6,42) for y in (6,26)),z(24,16,0,n)],
           ("[6,42]","[6,40]"),repair=True),
    single("two_stage_pallet","nested_floor_thickness",
           "Design a shallow parts pallet, 34 by 24 mm outside. Leave 2 mm side walls and a 3 mm floor. The inside depth is 8 mm. A central raised island at [10,8] occupies 12 by 8 mm and stands 3 mm above the tray floor.",
           "inside_depth",8,13,
           "difference(){cube([34,24,n+3]);difference(){translate([2,2,3])cube([30,20,n+1]);translate([10,8,2])cube([12,8,4]);}}",
           lambda n:(34,24,n+3),lambda n:[z(15,11,0,6),z(23,11,0,3),z(1,10,0,n+3),z(4,5,0,3)],
           ("cube([12,8,4])","cube([12,8,3])"),edit="Deepen the tray to 13 mm internally without moving its floor or changing the island."),
    single("winged_guide_fence","shared_symmetry_from_span",
           "Create a 60 mm long, 24 mm wide, 5 mm thick guide plate. Two 5 mm wide ears rise 7 mm above the plate at opposite ends, leaving its middle open. Start each upright 3 mm inward from its end. Drill 3 mm through each ear center and through the base below it, on the width centerline.",
           "span",60,74,
           "difference(){union(){cube([n,24,5]);for(x=[3,n-8])translate([x,7,4])cube([5,10,8]);}for(x=[5.5,n-5.5])translate([x,12,-1])cylinder(d=3,h=15,$fn=40);}",
           lambda n:(n,24,12),lambda n:[z(5.5,12),z(n-5.5,12),z(4,8,0,12),z(n-4,8,0,12),z(n/2,12,0,5)],
           ("[5.5,n-5.5]","[5.5,n-8.5]")),
    single("oblique_stock_well","polygon_pocket_relative_alignment",
           "Make a 36 by 28 mm sample block 10 mm high. Cut a centered 16 by 8 mm shallow rectangular recess rotated 30 degrees around Z. Keep the bottom flat and the exterior rectangular.",
           "height",10,15,
           "difference(){cube([36,28,n]);translate([18,14,n-5])rotate([0,0,30])linear_extrude(6)square([16,8],center=true);}",
           lambda n:(36,28,n),lambda n:[z(18,14,0,n-5),z(24,17,0,n-5),z(24,10,0,n),z(12,11,0,n-5)],
           ("[0,0,30]","[0,0,-30]"),assumption="Use a 5 mm discretionary pocket depth."),
    single("vented_trapezoid_cart","tapered_outline_holes_at_stations",
           "Extrude a flat trapezoid 5 mm thick. Its base runs from X=0 to 52 mm at Y=0. Its top is inset by 8 mm on both sides at Y=24. Add two 4 mm holes on Y=12, each inset 8 mm from the outline at that height.",
           "base",52,64,
           "difference(){linear_extrude(5)polygon([[0,0],[n,0],[n-8,24],[8,24]]);for(x=[12,n-12])translate([x,12,-1])cylinder(d=4,h=7,$fn=40);}",
           lambda n:(n,24,5),lambda n:[z(12,12),z(n-12,12),z(5,12,0,5),z(5,21),z(n/2,12,0,5)],
           ("[12,n-12]","[10,n-10]")),
]

def paired(key, strategy, prompt, parameter, start, end, main_code, mate_code, pose, checks_for,
           fault, *, edit="", repair=False, assumption=""):
    def design(value):
        manifest = {"name": key.replace("_", " ").capitalize(),
                    "source": f"n=$forma_{parameter};\nmodule stock() {{ {main_code} }}\nmodule mate() {{ {mate_code} }}",
                    "parameters": [{"id": parameter, "name": parameter.replace("_", " ").capitalize(),
                                    "type": "number", "unit": "mm", "value": value,
                                    "min": min(start, end), "max": max(start, end)}],
                    "components": [part("stock", "Stock", module="stock"),
                                   part("mate", "Mate", module="mate", translation=pose[0], rotation=pose[1])]}
        return manifest

    def checks(value):
        return [{"kind": "components", "ids": ["stock", "mate"]}, *checks_for(value)]

    def defect(target):
        target["components"][1]["transform"][fault[0]][fault[1]] += fault[2]

    return Exercise(key, strategy, prompt, parameter, start, end,
                    design, checks, defect, edit, repair, assumption, "complex")


ASSEMBLIES = [
    paired("bevel_coupon_fixture", "bevel_to_complement_midair",
           "Build a registration fixture with two separate parts. A 30 by 20 mm base has a 6 mm floor and a wedge rising to 14 mm at its far X edge. The sloping face starts at X=5. Float a 10 by 10 by 3 mm datum coupon at [14,5,23] and rotate it 90 degrees around Z. Keep the coupon in place even if the wedge span later changes.",
           "base_length",30,42,
           "rotate([90,0,0])translate([0,0,-20])linear_extrude(20)polygon([[0,0],[n,0],[n,14],[5,6],[0,6]]);",
           "cube([10,10,3]);",([14,5,23],[0,0,90]),
           lambda n:[dim("stock",n,20,14),dim("mate",10,10,3),
                     {"kind":"bounds","id":"mate","mm":[[4,5,23],[14,15,26]]},
                     {"kind":"gap","id":"stock","other":"mate","axis":"z","mm":9},
                     section("stock",(10,7),[0,6+8*5/(n-5)]),section("mate",(6,9),[23,26])],
           ("rotation",2,90),edit="Extend the wedge base to 42 mm. Preserve its end heights, wedge datum, and the coupon's shape and pose."),
    paired("wash_station_receiver","vertical_seat_and_inset_gap",
           "Make a wash station from a 32 by 26 mm drip base and a removable open-bottom collar. The base is 5 mm thick with a 12 by 10 mm drain window centered at [16,13]. The collar bottom is 0.6 mm above the base top. Center a 22 by 18 mm rectangular collar over the drain, with 2 mm wall thickness and 8 mm height.",
           "base_length",32,39,
           "difference(){cube([n,26,5]);translate([10,8,-1])cube([12,10,7]);}",
           "difference(){cube([22,18,8]);translate([2,2,-1])cube([18,14,10]);}",([5,4,5.6],[0,0,0]),
           lambda n:[dim("stock",n,26,5),dim("mate",22,18,8), section("stock",(16,13),[]),
                     section("mate",(16,13),[]),section("mate",(6,13),[5.6,13.6]),
                     {"kind":"bounds","id":"mate","mm":[[5,4,5.6],[27,22,13.6]]},
                     {"kind":"gap","id":"stock","other":"mate","axis":"z","mm":.6}],
           ("translation",2,1.5),repair=True),
    paired("escapement_stop_layout","shaft_below_off_axis_flag",
           "Make a two-part inspection layout: a 38 mm long flat bracket 24 by 5 mm in YZ, and a separate flag standing vertically beyond it. Start the flag at [40,7,3], rotate it 90 degrees around X, and use 13 by 14 mm local footprint with 3 mm thickness. Drill a 4 mm hole at local [7,8] in the flag and another at [21,12] in the bracket.",
           "stock_length",38,35,
           "difference(){cube([n,24,5]);translate([21,12,-1])cylinder(d=4,h=7,$fn=40);}",
           "difference(){cube([13,14,3]);translate([7,8,-1])cylinder(d=4,h=5,$fn=40);}",
           ([40,7,3],[90,0,0]),
           lambda n:[dim("stock",n,24,5),dim("mate",13,14,3),section("stock",(21,12),[]),
                     section("mate",(47,11),[],"y"),section("mate",(44,11),[4,7],"y"),
                     {"kind":"gap","id":"stock","other":"mate","axis":"x","mm":40-n}],
           ("rotation",0,-90)),
    paired("speaker_locator_pair","coincident_axes_fit_with_stop",
           "Model an alignment sleeve with a separate plug below it. Sleeve OD 24 mm, through bore 14.8 mm, initial sleeve height 20 mm. Put both axes through XY origin. The plug shaft is 14 mm diameter and 12 mm long with a 20 mm diameter, 3 mm thick stop disc at its underside. Leave 2 mm between the shaft top and sleeve bottom in the inspection pose.",
           "sleeve_height",20,28,
           "difference(){cylinder(d=24,h=n,$fn=72);translate([0,0,-1])cylinder(d=14.8,h=n+2,$fn=72);}",
           "cylinder(d=20,h=3,$fn=72);translate([0,0,2])cylinder(d=14,h=13,$fn=72);",
           ([0,0,-17],[0,0,0]),
           lambda n:[dim("stock",24,24,n),dim("mate",20,20,15),section("stock",(7.2,0),[]),
                     section("stock",(7.6,0),[0,n]),section("mate",(6.8,0),[-17,-2]),
                     section("mate",(7.2,0),[-17,-14]),
                     {"kind":"bounds","id":"mate","mm":[[-10,-10,-17],[10,10,-2]]},
                     {"kind":"gap","id":"mate","other":"stock","axis":"z","mm":2}],
           ("translation",0,2.2),repair=True),
    paired("shared_saddle_mount","coupled_width_mating_parts",
           "Build a split mounting saddle with a base and removable strap. Use a 32 mm wide base, 22 mm depth, 6 mm thick. Model a 4 mm thick strap matching the base footprint, 1 mm above it. Drill aligned 4 mm through-holes in both at Y=11 and 5 mm from each X edge. Expose the shared width and keep both end margins fixed.",
           "width",32,46,
           "difference(){cube([n,22,6]);for(x=[5,n-5])translate([x,11,-1])cylinder(d=4,h=8,$fn=40);}",
           "difference(){cube([n,22,4]);for(x=[5,n-5])translate([x,11,-1])cylinder(d=4,h=6,$fn=40);}",
           ([0,0,7],[0,0,0]),
           lambda n:[dim("stock",n,22,6),dim("mate",n,22,4), *(section(p,(x,11),[]) for p in ("stock","mate") for x in (5,n-5)),
                     section("stock",(n/2,11),[0,6]),section("mate",(n/2,11),[7,11]),
                     {"kind":"gap","id":"stock","other":"mate","axis":"z","mm":1}],
           ("translation",1,3),edit="Widen both mating parts to 46 mm. Keep the holes aligned and the gap at 1 mm."),
    paired("calibration_wedge_pair","parallel_surfaces_rotated_contact",
           "Make a wedge gauge 26 mm along X and 18 mm wide with 3 mm height at X=0 and 12 mm at X=26. Add a separate 16 by 10 by 2 mm coupon positioned at [22,6,16] and rotated 90 degrees about Z; its offset from the tallest part of the wedge is 4 mm.",
           "wedge_run",26,33,
           "translate([0,18,0])rotate([90,0,0])linear_extrude(18)polygon([[0,0],[n,0],[n,12],[0,3]]);",
           "cube([16,10,2]);",([22,6,16],[0,0,90]),
           lambda n:[dim("stock",n,18,12),dim("mate",16,10,2),
                     section("stock",(13,9),[0,3+9*13/n]),section("mate",(15,15),[16,18]),
                     {"kind":"bounds","id":"mate","mm":[[12,6,16],[22,22,18]]},
                     {"kind":"gap","id":"stock","other":"mate","axis":"z","mm":4}],
           ("rotation",2,90)),
]

EXTENSION_SOLIDS = [
    single("window_web_frame","opposed_windows_in_web",
           "Print a 54 by 28 by 8 mm web plate. Cut two 16 by 12 mm rectangular windows at mid-width, symmetric about mid-length. Leave 6 mm of material between the windows. Preserve a continuous perimeter.",
           "length",54,62,
           "difference(){cube([n,28,8]);for(x=[n/2-19,n/2+3])translate([x,8,-1])cube([16,12,10]);}",
           lambda n:(n,28,8),lambda n:[z(n/2-10,14),z(n/2+10,14),z(n/2,14,0,8),z(n/2+4,14),z(n/2+4,5,0,8)],
           ("n/2+3","n/2+7"),edit="Lengthen to 62 mm. Recenter the windows without changing their size or separation."),
    single("unilateral_lap_coupon","half_lap_depth_step",
           "Make a 52 by 17 mm half-lap coupon from 8 mm stock. At the positive X end, mill away the upper half of the stock for 17 mm. Keep the full thickness elsewhere. Drill a vertical 3 mm hole in the middle of the lap and centered in Y.",
           "stock",8,12,
           "difference(){cube([52,17,n]);translate([35,-1,n/2])cube([18,19,n]);translate([43.5,8.5,-1])cylinder(d=3,h=n+2,$fn=40);}",
           lambda n:(52,17,n),lambda n:[z(20,8,0,n),z(39,8,0,n/2),z(43.5,8.5),z(46,8,0,n/2)],
           ("[35,-1,n/2]","[35,-1,n/3]")),
    single("punch_index_ring","annular_index_two_pitch",
           "Build a flat annular indexing ring, OD 48 mm and ID 28 mm, 6 mm thick. Drill six 3 mm holes every 60 degrees on the 19 mm pitch radius. Start at 15 degrees from +X.",
           "thickness",6,9,
           "difference(){cylinder(d=48,h=n,$fn=96);translate([0,0,-1])cylinder(d=28,h=n+2,$fn=72);for(a=[15:60:315])rotate([0,0,a])translate([19,0,-1])cylinder(d=3,h=n+2,$fn=40);}",
           lambda n:(48,48,n),lambda n:[z(18.35,4.92),z(4.92,18.35),z(-13.43,13.43),z(-18.35,-4.92),z(-4.92,-18.35),z(13.43,-13.43),z(19,0,0,n),z(0,0)],
           ("[15:60:315]","[5:60:305]"),repair=True),
    single("interlocked_sight_slot","hull_capsule_and_blind_step",
           "Make a 42 by 22 by 7 mm inspection plate. Cut a round-ended through-slot 6 mm wide with end centers at [12,11] and [30,11]. Add a rectangular sight recess from above between X=16 and 26, 12 mm wide about Y=11. Leave 2 mm of floor where the recess does not intersect the slot.",
           "stock",7,10,
           "difference(){cube([42,22,n]);hull()for(x=[12,30])translate([x,11,-1])cylinder(r=3,h=n+2,$fn=48);translate([16,5,2])cube([10,12,n]);}",
           lambda n:(42,22,n),lambda n:[z(12,11),z(30,11),z(21,11),z(20,6,0,2),z(15,6,0,n)],
           ("[16,5,2]","[16,5,3]")),
    single("quarter_turn_sight","arc_segment_axis_and_bore",
           "Extrude a 90 degree annular segment between radii 12 and 24 mm, from +X to +Y, 5 mm high. Add a vertical round hole of diameter 4 mm at radius 18 mm and angle 45 degrees.",
           "thickness",5,8,
           "difference(){rotate_extrude(angle=90,$fn=96)translate([12,0])square([12,n]);rotate([0,0,45])translate([18,0,-1])cylinder(d=4,h=n+2,$fn=40);}",
           lambda n:(24,24,n),lambda n:[z(12.73,12.73),z(17,5,0,n),z(-2,18),z(6,6)],
           ("[0,0,45]","[0,0,34]"),complexity="complex"),
    single("adjustable_pump_shim","double_face_steps",
           "I need a 40 by 20 mm flat pump shim, 4 mm thick, with a centered 14 by 8 mm clearance window running through it. Open the window to the edge of the shim via a narrow 4 mm-wide installation slit along the X centerline in Y, towards +X. Leave the −X end intact.",
           "stock",4,7,
           "difference(){cube([40,20,n]);translate([13,6,-1])cube([14,8,n+2]);translate([24,8,-1])cube([17,4,n+2]);}",
           lambda n:(40,20,n),lambda n:[z(20,10),z(38,10),z(2,10,0,n),z(38,6,0,n),z(20,4,0,n)],
           ("[24,8,-1]","[24,11,-1]")),
    single("calibration_boss_spine","separate_collar_heights",
           "Make a gauge plate 48 by 22 mm with a 4 mm floor and two circular bosses at [13,11] and [35,11]. Both bosses have a 12 mm exterior diameter; the first rises to 12 mm overall and the second is 4 mm shorter. Drill a 4 mm bore through both bosses and the floor.",
           "first_height",12,16,
           "difference(){union(){cube([48,22,4]);for(i=[0:1])translate([13+22*i,11,0])cylinder(d=12,h=n-4*i,$fn=56);}for(x=[13,35])translate([x,11,-1])cylinder(d=4,h=n+2,$fn=40);}",
           lambda n:(48,22,n),lambda n:[z(13,11),z(35,11),z(16,11,0,n),z(38,11,0,n-4),z(23,11,0,4)],
           ("n-4*i","n-3*i"),edit="Increase the tall boss to 16 mm overall. Keep the offset between boss heights, bores and floor thickness."),
    single("split_corner_tray","offset_scupper_through_wall",
           "Make a shallow 37 by 29 mm tray with 2 mm walls and a 3 mm solid floor. Aim for 11 mm outside height. Cut a 6 mm wide scupper centered at X=28 through the +Y edge, starting at floor level, leaving the floor continuous.",
           "external_height",11,15,
           "difference(){cube([37,29,n]);translate([2,2,3])cube([33,25,n]);translate([25,26,3])cube([6,4,n]);}",
           lambda n:(37,29,n),lambda n:[z(28,28,0,3),z(20,28,0,n),z(28,12,0,3),z(1,15,0,n)],
           ("[25,26,3]","[22,26,3]"),repair=True),
    single("dual_face_access_block","orthogonal_access_with_stop",
           "Make a 44 by 26 by 12 mm block. Add a rectangular side opening 8 mm high and 10 mm wide from Y=0 to Y=16. Center the opening in X and start at Z=2. Add a 5 mm top access bore that reaches this opening at [22,7]. Keep the underside intact.",
           "height",12,18,
           "difference(){cube([44,26,n]);translate([17,-1,2])cube([10,17,8]);translate([22,7,6])cylinder(d=5,h=n,$fn=44);}",
           lambda n:(44,26,n),lambda n:[z(22,7,0,2),z(22,12,0,2,10,n),z(22,19,0,n),("y",(22,5),[16,26])],
           ("[22,7,6]","[28,7,6]")),
    single("corner_pillar_keyhole","keyhole_unequal_circles",
           "Make a 30 by 21 mm rectangular keyhole plate 6 mm thick. At Y=10, cut a 10 mm entry circle centered at X=9, a 4 mm small circle centered at X=21, and a straight 4 mm-wide slot connecting their centers.",
           "thickness",6,9,
           "difference(){cube([30,21,n]);translate([9,10,-1])cylinder(d=10,h=n+2,$fn=64);translate([21,10,-1])cylinder(d=4,h=n+2,$fn=40);translate([9,8,-1])cube([12,4,n+2]);}",
           lambda n:(30,21,n),lambda n:[z(9,13),z(15,10),z(21,10),z(21,13,0,n),z(15,13,0,n)],
           ("[9,8,-1]","[9,10.5,-1]")),
]
