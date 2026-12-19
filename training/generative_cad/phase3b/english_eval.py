"""Build a separate English evaluation set. These fixtures are never SFT data."""

import argparse
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

from backend.generative_cad.runner import ScadError, discover_executable
from ..contract import json_text, normalize
from ..dataset import broken_version, measure_sample, validate_partitions, write_jsonl
from ..pilot import CASES, dim, part, probe, sample
from ..verification import RenderCache


ENGLISH_CASES = [
    sample("radial_mount_flange", "test", "mounting", "indexed_radial_drilling",
           ("Create a 44 mm diameter mounting flange 5 mm thick, with a centered 16 mm through bore and four 4 mm through holes. Place the four centers at radius 15 mm at 0, 90, 180 and 270 degrees. Expose thickness.",
            "Increase flange thickness to 8 mm. Keep the outer diameter, bore diameter, and all four bolt centers unchanged."),
           "thickness", (5, 8),
           """difference(){
  cylinder(d=44,h=$forma_thickness,$fn=64);
  translate([0,0,-1]) cylinder(d=16,h=$forma_thickness+2,$fn=64);
  for(a=[0:90:270]) rotate([0,0,a]) translate([15,0,-1])
    cylinder(d=4,h=$forma_thickness+2,$fn=32);
}""",
           lambda n: [dim("radial_mount_flange", 44, 44, n)],
           checks=[probe("radial_mount_flange", [x,y,-1], [x,y,10], False)
                   for x,y in [(0,0),(15,0),(0,15),(-15,0),(0,-15)]] +
                  [probe("radial_mount_flange", [11,0,-1], [11,0,10], True)],
           review=["Bolt-hole diameters and ligament strength beyond sampled centerlines"]),
    sample("transition_shroud", "test", "curved", "section_hull_transition",
           ("Loft a tapered shroud from a 32 by 24 mm bottom rectangle at the origin to an 18 by 14 mm rectangle at X=7, Y=5. Height is 18 mm. Cut an 8 by 8 mm axial passage from X=12, Y=8 through both ends. Expose height.",
            "Stretch the shroud to 25 mm high, retaining both end sections and the same passage."),
           "height", (18, 25),
           """difference() {
  hull() {
    cube([32,24,1]);
    translate([7,5,$forma_height-1]) cube([18,14,1]);
  }
  translate([12,8,-1]) cube([8,8,$forma_height+2]);
}""",
           lambda n: [dim("transition_shroud", 32, 24, n)],
           checks=[probe("transition_shroud", [16,12,-1], [16,12,27], False),
                   probe("transition_shroud", [10,10,-1], [10,10,27], True)],
           review=["Passage corner shape and taper between sampled sections"]),
    sample("coaxial_register", "test", "assembly", "coaxial_clearance_pair",
           ("Make a separate sleeve and post on the same Z axis. The sleeve is OD 22 mm, ID 10 mm and 12 mm high, starting at Z=2. The post is 8 mm diameter and 16 mm high from Z=0. Expose sleeve height. Keep the parts independent.",
            "Increase the sleeve height to 16 mm. Preserve its Z=2 placement, the post, and the 1 mm radial clearance."),
           "height", (12, 16),
           """module sleeve(){ difference(){
  cylinder(d=22,h=$forma_height,$fn=64);
  translate([0,0,-1]) cylinder(d=10,h=$forma_height+2,$fn=64);
} }
module post(){ cylinder(d=8,h=16,$fn=64); }""",
           lambda n: [dim("sleeve",22,22,n), dim("post",8,8,16),
                      {"kind":"bounds","id":"sleeve","mm":[[-11,-11,2],[11,11,n+2]]}],
           parts=[part("sleeve","Sleeve",module="sleeve",translation=[0,0,2]),
                  part("post","Post",module="post")],
           checks=[probe("sleeve",[4.75,0,-1],[4.75,0,20],False),
                   probe("sleeve",[5.25,0,-1],[5.25,0,20],True),
                   probe("post",[3.9,0,-1],[3.9,0,20],True),
                   probe("post",[4.25,0,-1],[4.25,0,20],False)],
           review=["Continuous clearance around the circumference and under manufacturing tolerances"]),
    sample("counterbored_seat", "test", "fastener", "stepped_axial_recess",
           ("Make a 26 by 20 mm block, 12 mm high. At X=13 and Y=10, drill a 4 mm through hole and a 10 mm counterbore 4 mm deep from the top. Keep the overall height editable.",
            "Raise the top to 16 mm. Keep the recess 4 mm deep from the new top and leave the through bore in the same position."),
           "height", (12, 16),
           """difference() {
  cube([26,20,$forma_height]);
  translate([13,10,-1]) cylinder(d=4,h=$forma_height+2,$fn=48);
  translate([13,10,$forma_height-4]) cylinder(d=10,h=5,$fn=48);
}""",
           lambda n: [dim("counterbored_seat",26,20,n),
                      probe("counterbored_seat",[13,10,-1],[13,10,n+1],False),
                      probe("counterbored_seat",[16,10,n-3.8],[16,10,n+1],False),
                      probe("counterbored_seat",[16,10,n-4.2],[16,10,n+1],True)],
           review=["Seat flatness, nominal bore diameters and concentricity beyond sampled witnesses"]),
]


def build(output):
    discover_executable()
    cases = deepcopy(ENGLISH_CASES)
    coaxial = next(case for case in cases if case["family"] == "coaxial_register")
    coaxial["modified_checks"].append({"kind":"unchanged","id":"post"})
    validate_partitions(CASES + cases)
    records = []
    cache = RenderCache()
    for index, case in enumerate(cases):
        before, after = case["before"], case["after"]
        records.append(measure_sample(cache, case, "generate", before, case["checks"]))
        records.append(measure_sample(cache, case, "modify", after, case["modified_checks"], before))
        broken = broken_version(before, index % 3)
        try:
            cache.render(normalize(broken, case["family"]))
        except ScadError as error:
            if error.code not in {"render_failed", "invalid_mesh", "empty_geometry"}:
                raise
            feedback = {"code": error.code, "error": str(error).replace("input.scad", "component source"),
                        "component_id": (error.execution or {}).get("component_id")}
        else:
            raise ValueError(f"{case['family']}: negative fixture unexpectedly passed.")
        records.append(measure_sample(cache, case, "repair", before, case["checks"], broken, feedback))
    for row in records:
        if row["language"] != "en":
            raise ValueError(f"{row['sample_id']}: evaluation instruction must be English.")
        row["benchmark"] = "phase3b-english-evaluation-v1"
    output.parent.mkdir(parents=True, exist_ok=True)
    write_jsonl(output, records)
    report = {"cases": len(records), "families": [case["family"] for case in cases],
              "language": "en", "generation": 4, "modification": 4, "repair": 4,
              "automatic_assertions": sum(len(row["validation"]["checks"]) for row in records),
              "dataset_sha256": sha256(output.read_bytes()).hexdigest(),
              "status": "authored references validated, reserved for English evaluation; no model inference"}
    output.with_suffix(".report.json").write_text(json_text(report) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    print(json_text(build(parser.parse_args().output)))
