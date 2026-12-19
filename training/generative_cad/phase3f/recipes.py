"""Offline compositional engineering exercises for the full V2 expansion."""

from dataclasses import dataclass

from ..pilot import dim, part
from .checks import section
from .fixtures import Exercise


@dataclass(frozen=True)
class Stock:
    key: str
    instruction: str
    code: str
    station: tuple
    exterior: tuple


STOCKS = (
    Stock("square_blank", "Use a 64 by 48 mm rectangular footprint at the origin.",
          "cube([64,48,n]);", (1,1), (-1,18)),
    Stock("swept_corner", "Use a 64 by 48 mm footprint with 6 mm diagonal cuts across all four corners.",
          "linear_extrude(n)polygon([[6,0],[58,0],[64,6],[64,42],[58,48],[6,48],[0,42],[0,6]]);", (4,4),(1,1)),
    Stock("filleted_corner", "Round the four exterior corners to R5 within the 64 by 48 mm envelope.",
          "linear_extrude(n)hull()for(x=[5,59])for(y=[5,43])translate([x,y])circle(r=5,$fn=36);", (3,3),(0.5,0.5)),
    Stock("clipped_front", "Clip just the two corners at Y=0 by 8 mm from both adjacent edges.",
          "linear_extrude(n)polygon([[8,0],[56,0],[64,8],[64,48],[0,48],[0,8]]);", (2,46),(1,1)),
    Stock("tapered_rear", "Use a trapezoid, 64 mm wide at Y=0 and 48 mm wide at Y=48, centered across X.",
          "linear_extrude(n)polygon([[0,0],[64,0],[56,48],[8,48]]);", (2,5),(2,45)),
    Stock("clipped_one_side", "Clip the +X,+Y corner back 10 mm along both edges, leaving the other corners square.",
          "linear_extrude(n)polygon([[0,0],[64,0],[64,38],[54,48],[0,48]]);", (62,2),(62,46)),
    Stock("scalloped_sides", "Keep the 64 by 48 mm envelope but scallop the center of each short X-end edge with an inward R5 half-round cut.",
          "difference(){cube([64,48,n]);for(x=[0,64])translate([x,24,-1])cylinder(r=5,h=n+2,$fn=40);}", (2,10),(2,24)),
    Stock("end_tabs", "Use a central strip from X=6 to 58 over the 48 mm width. Extend integral end tabs to X=0 and X=64 between Y=15 and 33.",
          "union(){translate([6,0,0])cube([52,48,n]);translate([0,15,0])cube([64,18,n]);}", (2,24),(2,10)),
    Stock("relieved_sides", "Use a 64 by 48 mm envelope and square corner datum pads. Recess the two X-end edges by 5 mm between Y=8 and 40.",
          "difference(){cube([64,48,n]);translate([-1,8,-1])cube([6,32,n+2]);translate([59,8,-1])cube([6,32,n+2]);}", (2,4),(2,15)),
    Stock("round_nose", "Use a 64 by 48 mm outline with a half-round nose on the +X end. Its center is [40,24], and the flat rectangular region reaches that center.",
          "linear_extrude(n)union(){square([40,48]);translate([40,24])circle(r=24,$fn=72);}", (2,4),(62,8)),
    Stock("double_nose", "Use a capsule outline in the 64 by 48 mm envelope. The straight strip has end centers at [24,24] and [40,24], joined by radius-24 noses.",
          "linear_extrude(n)hull()for(x=[24,40])translate([x,24])circle(r=24,$fn=72);", (2,24),(1,2)),
    Stock("corner_relief", "Use a 64 by 48 mm rectangle with a 6 mm square relief at each of its corners, leaving central locating shoulders.",
          "difference(){cube([64,48,n]);for(x=[-1,58])for(y=[-1,42])translate([x,y,-1])cube([7,7,n+2]);}", (4,12),(2,2)),
    Stock("asymmetric_tabs", "Run the main body from X=6 to 58. Extend the left key tab between Y=8 and 20, and extend the right key tab between Y=28 and 40, both to the 64 mm overall span.",
          "union(){translate([6,0,0])cube([52,48,n]);translate([0,8,0])cube([7,12,n]);translate([57,28,0])cube([7,12,n]);}", (2,14),(2,30)),
)


@dataclass(frozen=True)
class Machining:
    key: str
    instruction: str
    tool: str
    stations: tuple
    offset: str = "[4,0,0]"


TOOLS = (
    Machining("diagonal_pair","Drill two 4 mm through-bores at [24,17] and [40,31].",
              "for(p=[[24,17],[40,31]])translate([p[0],p[1],-1])cylinder(d=4,h=n+2,$fn=28);",
              ((24,17,None),(40,31,None),(24,31,"full"))),
    Machining("cross_slot","Cut a 5 mm-wide through-slot along Y, with round end centers at [32,17] and [32,31].",
              "hull()for(y=[17,31])translate([32,y,-1])cylinder(d=5,h=n+2,$fn=30);",
              ((32,17,None),(32,24,None),(32,31,None),(39,24,"full"))),
    Machining("blind_oil_well","Add an 8 mm-radius reservoir centered at [32,24], leaving a 4 mm floor.",
              "translate([32,24,4])cylinder(r=8,h=n,$fn=40);",
              ((32,24,4),(25,24,4),(22,24,"full")), "[5,0,0]"),
    Machining("counterseat","Drill a 6 mm through-bore at [31,24] and open it to 12 mm diameter for the topmost 3 mm.",
              "union(){translate([31,24,-1])cylinder(d=6,h=n+2,$fn=36);translate([31,24,n-3])cylinder(d=12,h=4,$fn=44);}",
              ((31,24,None),(35.5,24,"top3"),(39,24,"full"))),
    Machining("rectangular_socket","Machine an 18 by 10 mm rectangular recess centered at [32,24], leaving a 5 mm floor.",
              "translate([23,19,5])cube([18,10,n]);",
              ((24,21,5),(40,27,5),(32,16,"full")), "[0,5,0]"),
    Machining("seat_and_vent","Make a 10 mm diameter pocket centered at [32,24] with a 5 mm floor, then drill a 3 mm drain through that floor at X=32 and Y=24.",
              "translate([32,24,-1])union(){cylinder(d=3,h=n+2,$fn=32);translate([0,0,6])cylinder(d=10,h=n,$fn=44);}",
              ((32,24,None),(35,24,5),(41,24,"full"))),
    Machining("perimeter_hex","Cut a vertical through-hexagon centered at [32,24], with corners on a 6 mm radius and one corner toward +X.",
              "translate([32,24,-1])cylinder(r=6,h=n+2,$fn=6);",
              ((32,24,None),(37,24,None),(32,29.8,"full")), "[8,0,0]"),
    Machining("twin_levels","Cut circular pockets of diameter 7 mm at [25,24] and [39,24]. Keep floor heights of 3 and 6 mm respectively.",
              "for(p=[[25,3],[39,6]])translate([p[0],24,p[1]])cylinder(d=7,h=n,$fn=32);",
              ((25,24,3),(39,24,6),(32,24,"full"))),
)


@dataclass(frozen=True)
class Arrangement:
    key: str
    instruction: str
    source: str
    anchors: tuple
    assembly: bool = False


ARRANGEMENTS = (
    Arrangement("pin_register","Add two 3 mm register bores through the stock at [15,14] and [49,34].",
                "for(p=[[15,14],[49,34]])translate([p[0],p[1],-1])cylinder(d=3,h=n+2,$fn=24);",
                ((15,14,None),(49,34,None))),
    Arrangement("edge_slots","Cut 5 mm-wide rectangular tie slots through the stock at X=15 and X=49, both centered on Y=24 and 10 mm long along Y.",
                "for(x=[15,49])translate([x-2.5,19,-1])cube([5,10,n+2]);",
                ((15,20,None),(49,28,None),(15,16,"full"))),
    Arrangement("raised_lands","Integrally raise two 4 mm-high, 8 mm diameter datum pads centered at [16,23] and [48,23].",
                "for(x=[16,48])translate([x,23,n-1])cylinder(d=8,h=5,$fn=32);",
                ((16,23,"raised"),(48,23,"raised"),(16,29,"full"))),
    Arrangement("gauging_flag","Include a separate 12 by 8 by 3 mm gauge flag, rotated 90 degrees around Z at [77,11,2]. It has a 3 mm hole centered at local [6,4].",
                "", (), True),
)


def intervals(mark, value):
    if mark is None:
        return ()
    if mark == "full":
        return (0,value)
    if mark == "top3":
        return (0,value-3)
    if mark == "raised":
        return (0,value+4)
    return (0,mark)


def compose(stock, tool, arrangement, ordinal):
    key = f"{stock.key}_{tool.key}_{arrangement.key}"
    start, end = (12,16) if ordinal % 2 else (14,19)
    instruction = (f"Make a {start} mm-thick part in a 64 by 48 mm XY envelope. "
                   f"{stock.instruction} {tool.instruction} {arrangement.instruction}")
    if ordinal % 7 == 0:
        instruction = (f"I need this fixture plate for a layout check. {stock.instruction} "
                       f"{tool.instruction} {arrangement.instruction} Choose a workable stock thickness.")
    datum = "Use a Z-up datum at the bottom of the stock."
    tool_code = f"translate([0,0,0]){{{tool.tool}}}"
    if arrangement.key == "raised_lands":
        center = f"union(){{difference(){{stock();{tool_code}}}{arrangement.source}}}"
    else:
        center = f"difference(){{stock();{tool_code}{arrangement.source}}}"
    program = f"n=$forma_thickness;\nmodule stock(){{{stock.code}}}\nmodule fixture(){{{center}}}"
    if arrangement.assembly:
        program += "\nmodule flag(){difference(){cube([12,8,3]);translate([6,4,-1])cylinder(d=3,h=5,$fn=28);}}"

    def design(value):
        components = [part("plate","Fixture plate",module="fixture")]
        if arrangement.assembly:
            components.append(part("flag","Gauge flag",module="flag",translation=[77,11,2],rotation=[0,0,90]))
        return {"name": key.replace("_"," ").capitalize(), "source": program,
                "parameters": [{"id":"thickness","name":"Stock thickness","type":"number","unit":"mm",
                                "value":value,"min":start,"max":end}],
                "components": components}

    def checks(value):
        ids = ["plate","flag"] if arrangement.assembly else ["plate"]
        result = [{"kind":"components","ids":ids},
                  dim("plate",64,48,value+4 if arrangement.key=="raised_lands" else value),
                  section("plate",stock.station,(0,value)),section("plate", stock.exterior,())]
        for x,y,mark in [*tool.stations,*arrangement.anchors]:
            result.append(section("plate",(x,y),intervals(mark,value)))
        if arrangement.assembly:
            result.extend([dim("flag",12,8,3),
                           {"kind":"bounds","id":"flag","mm":[[69,11,2],[77,23,5]]},
                           {"kind":"gap","id":"plate","other":"flag","axis":"x","mm":5},
                           section("flag",(73,17),()),section("flag",(75,14),(2,5))])
        return result

    def defect(target):
        if arrangement.assembly:
            target["components"][1]["transform"]["translation"][0] += 3
        elif ordinal % 5 == 0:
            # Suppressing the machining operation leaves a watertight stock and its other features.
            target["source"] = target["source"].replace(tool_code,"")
        elif tool.key == "twin_levels" and ordinal % 3 == 0:
            target["source"] = target["source"].replace("[[25,3],[39,6]]","[[25,6],[39,3]]")
        elif tool.key == "cross_slot" and ordinal % 3 == 0:
            target["source"] = target["source"].replace("translate([32,y,-1])","translate([y+8,24,-1])")
        elif tool.key == "counterseat" and ordinal % 3 == 0:
            target["source"] = target["source"].replace("[31,24,n-3]","[31,24,8]")
        else:
            target["source"] = target["source"].replace(tool_code,tool_code.replace("[0,0,0]",tool.offset,1))
    
    edit = f"Increase only the stock thickness to {end} mm. Keep the XY footprint, machined locations and floor or upper-seat depths as specified."
    if arrangement.assembly:
        edit += " Leave the flag unchanged in its existing pose."
    return Exercise(key, stock.key + "_" + tool.key, instruction + " " + datum, "thickness", start, end,
                    design, checks, defect, edit if ordinal % 5 == 0 else "", ordinal % 25 in (1,6,11,16),
                    f"Use {start} mm stock as the discretionary thickness." if ordinal % 7 == 0 else "",
                    "complex" if arrangement.assembly else "simple" if tool.key=="diagonal_pair" else "intermediate")


def exercises(batch):
    """100 distinct feature combinations per batch, with stock-grouped splits."""
    combinations = [(stock,tool,arrangement) for stock in STOCKS for tool in TOOLS for arrangement in ARRANGEMENTS]
    # Spread each stock over batches rather than placing all related variations in one run.
    selected = [(i, *choice) for i,choice in enumerate(combinations[:400]) if (i // 4 + i) % 4 == batch - 1]
    for ordinal,stock,tool,arrangement in selected:
        item = compose(stock,tool,arrangement,ordinal)
        split = "validation" if stock.key in {"filleted_corner","scalloped_sides","round_nose"} else "train"
        yield item, stock.key, split

def independent_exercises(batch):
    """Five additional geometry mechanisms outside the stock/feature grid."""
    from .fixtures import single, paired, z

    if batch != 2:
        return
    shapes = [
        single("indexed_crank_brace", "tapered_radial_arm",
               "Make a flat crank-shaped locating brace. Blend a 20 mm origin disk into a radius-6 disk centered 34 mm along X. Add a 6 mm hole at the origin and a 4 mm hole at the far disk center. Use a 7 mm thickness.",
               "stock",7,11,
               "difference(){linear_extrude(n)hull(){circle(r=10,$fn=56);translate([34,0])circle(r=6,$fn=56);}for(p=[[0,6],[34,4]])translate([p[0],0,-1])cylinder(d=p[1],h=n+2,$fn=36);}",
               lambda n:(50,20,n),lambda n:[z(0,0),z(34,0),z(19,2,0,n),z(34,8)],
               ("[[0,6],[34,4]]","[[0,6],[31,4]]"),edit="Increase the thickness to 11 mm, keeping the outline and both bore centers."),
        single("conical_cup_with_flats", "tapered_shell_clipped_two_flats",
               "Make an open-topped conical instrument cup. The outside flares from 28 mm diameter at the floor to 42 mm at the lip over 25 mm height. Leave about 2 mm radial side thickness and a 4 mm floor. Add parallel flats at X=-18 and X=18, keeping the specified taper in Y.",
               "height",25,34,
               "intersection(){difference(){cylinder(d1=28,d2=42,h=n,$fn=72);translate([0,0,4])cylinder(d1=24+14*4/n,d2=38+14/n,h=n-3,$fn=72);}translate([-18,-22,0])cube([36,44,n]);}",
               lambda n:(36,42,n),lambda n:[z(0,0,0,4),z(18.5,0),z(0,20,n*6/7,n)],
               ("[0,0,4]","[0,0,3]"),edit="Raise the lip to 34 mm. Retain its diameter, floor and flat separation.",complexity="complex"),
        single("stepped_packing_rib", "variable_pitch_height_ribs",
               "Create a 42 by 24 mm packing divider. Keep its sole 3 mm thick and support three cross ribs at X=8, X=20 and X=34. Each rib is 3 mm thick along X. Top elevations are 10, 14 and 17 mm.",
               "crest",17,21,
               "union(){cube([42,24,3]);for(pair=[[8,10],[20,14],[34,n]])translate([pair[0]-1.5,0,2])cube([3,24,pair[1]-2]);}",
               lambda n:(42,24,n),lambda n:[z(8,12,0,10),z(20,12,0,14),z(34,12,0,n),z(12,12,0,3)],
               ("[20,14]","[20,12]"),edit="Lift only the highest rib to 21 mm. Preserve both lower ribs and the sole."),
        paired("offset_spotting_bridge","retained_slide_telescoping_datum",
               "Make a two-part spotting bridge. Use a 40 mm-long L-shaped guide with a 20 mm by 4 mm foot and an upright 5 mm thick along Y and 15 mm high. Add a 14 by 8 mm loose marker plate, 3 mm thick, with its lower plane 2 mm above the upright and its corner at [8,7,17].",
               "span",40,51,
               "union(){cube([n,20,4]);cube([n,5,15]);}","cube([14,8,3]);",
               ([8,7,17],[0,0,0]),
               lambda n:[dim("stock",n,20,15),dim("mate",14,8,3),section("stock",(20,2),[0,15]),
                         section("stock",(20,10),[0,4]), section("mate",(12,11),[17,20]),
                         {"kind":"gap","id":"stock","other":"mate","axis":"z","mm":2}],
               ("translation",2,-1),edit="Extend the L-shaped guide to 51 mm. Keep the loose marker unchanged and in its current position."),
        single("inspection_spoked_wheel","spokes_between_hub_and_ring",
               "Model an inspection handwheel 50 mm across, with a 4 mm rim wall, 14 mm hub diameter, and a 5 mm shaft bore. Connect the hub and rim with three 5 mm-wide radial spokes starting at 20 degrees. Use 6 mm thickness along the shaft axis.",
               "thickness",6,9,
               "difference(){union(){difference(){cylinder(d=50,h=n,$fn=72);translate([0,0,-1])cylinder(d=42,h=n+2,$fn=72);}cylinder(d=14,h=n,$fn=56);for(a=[20:120:260])rotate(a)translate([5,-2.5,0])cube([17,5,n]);}translate([0,0,-1])cylinder(d=5,h=n+2,$fn=36);}",
               lambda n:(50,50,n),lambda n:[z(0,0),z(12.215,4.446,0,n),z(0,13),z(23,0,0,n)],
               ("[20:120:260]","[50:120:290]"),edit="Make the wheel 9 mm thick. Retain the bore, spoke angles and rim dimensions.",complexity="complex"),
    ]
    for item in shapes:
        yield item,item.key,"train"
