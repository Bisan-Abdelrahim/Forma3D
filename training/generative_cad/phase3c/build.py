"""Compile original lessons using the production contract and isolated mesh verification."""

import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import re

import numpy as np
import trimesh

from backend.generative_cad.runner import ScadError

from ..contract import chat, json_text, normalize, strict_json
from ..dataset import read_jsonl, stable_measurements, source_signature, write_jsonl
from ..pilot import CASES
from ..verification import RenderCache, verify
from .solids import SOLIDS
from .assemblies import ASSEMBLIES


ROOT = Path(__file__).resolve().parents[1]
FROZEN = {
    "data/train.jsonl": "1531afa62c0ff2bba342917099c795b653538b5ed821cd8a74134e9b761f4331",
    "data/validation.jsonl": "34c819d3a7be49d9f2c804286131f193a74cf1ab91582452d45766cdad7a1c80",
    "data/test.jsonl": "a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0",
    "phase3b/data/english-eval.jsonl": "224dcfeaba91ac30fee9a97547f0b3d6a842d2232e16d95809b335979706aa15",
}
MANUAL = ["Mechanical strength", "Load capacity", "Manufacturing feasibility", "Physical fit"]


def fingerprint(path):
    return sha256(path.read_bytes()).hexdigest()


def frozen_hashes():
    actual = {file: fingerprint(ROOT / file) for file in FROZEN}
    if actual != FROZEN:
        raise ValueError(f"Frozen file fingerprint mismatch: {actual}")
    return actual


def equivalent_mesh(before, after):
    """Compare sampled surfaces in both directions, independently of STL tessellation."""
    if before["transform"] != after["transform"]:
        return False
    meshes = [trimesh.Trimesh(vertices=part["mesh"]["vertices"], faces=part["mesh"]["triangles"],
                             process=False) for part in (before, after)]
    if not (np.allclose(meshes[0].bounds, meshes[1].bounds, atol=0.005, rtol=0)
            and np.isclose(meshes[0].volume, meshes[1].volume, atol=0.01, rtol=1e-5)):
        return False
    # Limit work for the fallback while retaining broad coverage of split faces.
    if any(len(mesh.faces) > 4096 for mesh in meshes):
        return False
    for source, target in (meshes, meshes[::-1]):
        points = np.concatenate([source.vertices, source.triangles_center])
        for offset in range(0, len(points), 16):
            _, distances, _ = trimesh.proximity.closest_point_naive(target, points[offset:offset + 16])
            if not np.all(distances <= 0.005):
                return False
    return True


def render_checks(cache, family, design, checks, prior=None):
    target = strict_json(json_text(design))
    result = cache.render(normalize(target, family))
    measurements = verify(result, [rule for rule in checks if rule["kind"] != "placement"], prior)
    components = {part["id"]: part for part in result["components"]}
    for item in measurements:
        component_id = item["id"]
        if (item["kind"] == "unchanged" and not item["passed"] and prior
                and component_id in prior and component_id in components
                and equivalent_mesh(prior[component_id], components[component_id])):
            item.update(actual=True, passed=True)
    for rule in checks:
        if rule["kind"] != "placement":
            continue
        expected = {name: rule[name] for name in ("translation", "rotation")}
        actual = components.get(rule["id"], {}).get("transform")
        measurements.append({"kind": "placement", "id": rule["id"], "actual": actual,
                             "expected": expected, "passed": actual == expected})
    return components, stable_measurements(measurements)


def rules(family, value, option):
    authored_rules = family.rules(value, option)
    return [{"kind": "components", "ids": [item["id"] for item in authored_rules
                                         if item["kind"] == "dimensions"]}, *authored_rules]


def assert_passed(checks):
    failed = [item for item in checks if not item["passed"]]
    if failed:
        raise ValueError(f"Engineering assertions failed: {json_text(failed)}")


def mutate(target, family):
    broken = deepcopy(target)
    first = broken["components"][0]
    source_owner = first if "source" in first else broken
    source = source_owner["source"]
    kind = family.failure
    if kind == "syntax":
        source_owner["source"] = source.replace(";", "", 1) + "\n("
    elif kind == "bad_parameter":
        source_owner["source"] = source.replace(f"$forma_{family.parameter}", "$forma_stock_size")
    elif kind == "disconnected":
        source_owner["source"] = source + "\ntranslate([200,200,200]) cube(3);"
    elif kind == "empty_geometry":
        source_owner["source"] = f"difference() {{union() {{{source}}} translate([-100,-100,-100]) cube(250);}}"
    elif kind == "wrong_dimension":
        broken["parameters"][0]["value"] = family.edited
    elif kind == "missing_feature":
        broken["parameters"][1]["value"] = False
    elif kind == "bad_placement":
        first["transform"]["translation"][0] += 8
    elif kind == "bad_transform":
        first["transform"]["rotation"] = [0, 90]
    elif kind == "bad_module":
        first["module"] += "_body"
    elif kind == "bad_component":
        first["source"] = "cube(2);"
    else:
        raise ValueError(f"Unknown fault {kind}")
    return broken


def diagnostic(cache, family, broken, expected):
    try:
        _, measurements = render_checks(cache, family.key, broken, expected)
    except ScadError as error:
        # Runtime message omits temp workspace names and nondeterministic process metadata.
        message = re.sub(r'forma-scad-[\w-]+', '<workspace>', str(error))
        return {"code": error.code, "message": message}
    failures = [{"kind": item["kind"], "id": item["id"], "observed": item.get("actual")}
                for item in measurements if not item["passed"]]
    if not failures:
        raise ValueError(f"Injected {family.failure} failed to produce a detectable error.")
    return {"code": "engineering_assertion_failed", "failed_checks": failures}


def assemble_rows(family):
    main, option, edit = family.design(family.initial, False), family.design(family.initial, True), family.design(family.edited, True)
    baseline = family.description
    feature = family.option_description
    jobs = [
        ("generate.base", baseline, main, family.initial, False, None),
        ("generate.feature", baseline + " " + feature, option, family.initial, True, None),
        ("modify.dimension", family.edit_description, edit, family.edited, True, option),
        ("repair", baseline + " " + feature, option, family.initial, True, None),
    ]
    if family.extra_edit:
        preserve = " Preserve the existing components, poses and dimensions."
        if family.failure in {"bad_module", "bad_transform"}:
            jobs.append(("modify.add", feature + preserve, option, family.initial, True, main))
        else:
            jobs.append(("modify.remove", f"Remove the {family.extra_edit.lower()}." + preserve,
                         main, family.initial, False, option))
    for suffix, instruction, target, value, enabled, previous in jobs:
        yield suffix, instruction, target, value, enabled, previous


def validated_row(cache, family, split, job):
    suffix, instruction, target, value, enabled, previous = job
    task = suffix.split(".")[0]
    expected = rules(family, value, enabled)
    prior = None
    if task == "modify":
        prior = {item["id"]: item for item in cache.render(normalize(previous, family.key))["components"]}
        unchanged = set(prior) - {target["components"][0]["id"]} if suffix.endswith("dimension") else set(prior)
        expected += [{"kind": "unchanged", "id": part["id"]} for part in target["components"]
                     if part["id"] in unchanged]
    parts, measurements = render_checks(cache, family.key, target, expected, prior)
    assert_passed(measurements)
    alternative_value = family.edited if value == family.initial else family.initial
    alternative = family.design(alternative_value, enabled)
    _, alternative_checks = render_checks(cache, family.key, alternative,
                                           rules(family, alternative_value, enabled))
    assert_passed(alternative_checks)
    feedback = None
    if task == "repair":
        previous = mutate(target, family)
        feedback = diagnostic(cache, family, previous, expected)
    return {
        "sample_id": f"{family.key}.{suffix}", "family": family.key, "strategy": family.strategy,
        "complexity": family.complexity, "language": "en", "task": task, "split": split,
        "provenance": {"origin": "Original authored offline fixture", "license": "CC0-1.0",
                       "definition": family.key, "repair_fault": family.failure if feedback else None},
        "requirements": {"assertions": expected, "manual_review": MANUAL},
        "validation": {"json_valid": True, "manifest_valid": True, "rendered": True, "geometry_valid": True,
                       "component_count": len(parts), "checks": measurements,
                       "components": [{"id": key, "mesh_checks": part["mesh"]["mesh_validation"]["checks"]}
                                      for key, part in parts.items()],
                       "alternative": {"id": family.parameter, "value": alternative_value, "checks": alternative_checks},
                       "repair_feedback": feedback},
        "messages": chat(task, instruction, target=target, previous=previous, feedback=feedback,
                         component_ids=list(parts) if task == "generate" else None),
    }


def audit(rows, benchmark):
    entries = []
    for row in [*rows, *benchmark]:
        message = strict_json(row["messages"][1]["content"])
        source = source_signature(strict_json(row["messages"][-1]["content"]))
        instruction = tuple(re.findall(r"[a-z]+|[0-9]+", message["instruction"].lower()))
        entries.append((row, source, instruction, set(zip(*(source[shift:] for shift in range(5)))),
                        set(zip(instruction, instruction[1:], instruction[2:]))))
    findings = []
    for index, (a, source, prompt, source_set, prompt_set) in enumerate(entries):
        for b, other_source, other_prompt, other_source_set, other_prompt_set in entries[index+1:]:
            if a["family"] == b["family"]:
                continue
            for field, exact, left, right in (
                ("source", source == other_source, source_set, other_source_set),
                ("instruction", prompt == other_prompt, prompt_set, other_prompt_set),
            ):
                overlap = len(left & right) / len(left | right) if left or right else 0.0
                if exact or overlap >= 0.90:
                    findings.append({"field": field, "samples": [a["sample_id"], b["sample_id"]],
                                     "similarity": round(overlap, 4), "exact": exact,
                                     "cross_partition": a["split"] != b["split"]})
    return findings


def build(output):
    hashes = frozen_hashes()
    cache = RenderCache(capacity=8)
    rows, rejected = [], []
    families = {case["family"]: case for case in CASES}
    benchmarks = [row for relative in list(FROZEN)[2:] for row in read_jsonl(ROOT / relative)]
    reserved = {row["family"] for row in benchmarks}
    for split in ("train", "validation"):
        for row in read_jsonl(ROOT / "data" / f"{split}.jsonl"):
            if row["language"] != "en":
                continue
            target = strict_json(row["messages"][-1]["content"])
            case = families[row["family"]]
            other = case["before"] if row["task"] == "modify" else case["after"]
            query = strict_json(row["messages"][1]["content"])
            before = None
            if row["task"] == "modify":
                before = {part["id"]: part for part in cache.render(normalize(query["design"], row["family"]))["components"]}
            _, checks = render_checks(cache, row["family"], target, row["requirements"]["assertions"], before)
            assert_passed(checks)
            paired_rules = case["checks"] if row["task"] == "modify" else case["modified_checks"]
            # Preserve the released pilot target and check the independently authored paired design.
            paired_prior = None
            if row["task"] != "modify":
                paired_prior = {part["id"]: part for part in cache.render(normalize(target, row["family"]))["components"]}
            _, paired_checks = render_checks(cache, row["family"], other, paired_rules, paired_prior)
            assert_passed(paired_checks)
            row["validation"]["alternative"] = {"id": other["parameters"][0]["id"],
                                                "value": other["parameters"][0]["value"],
                                                "checks": paired_checks}
            row["complexity"] = "pilot_unrated"
            row["validation"]["phase3c_rerendered"] = True
            rows.append(row)
    strategies = {row["strategy"]: row["split"] for row in rows}
    for family in [*SOLIDS, *ASSEMBLIES]:
        if family.key in reserved or family.key in families:
            raise ValueError(f"Family is already registered: {family.key}")
        bucket = int(sha256(f"309:{family.strategy}".encode()).hexdigest()[:8], 16) % 5
        split = strategies.setdefault(family.strategy, "validation" if bucket == 0 else "train")
        for job in assemble_rows(family):
            try:
                rows.append(validated_row(cache, family, split, job))
            except (ScadError, ValueError) as error:
                rejected.append({"sample_id": f"{family.key}.{job[0]}", "reason": str(error),
                                 "code": getattr(error, "code", "engineering_assertion_failed")})
        print(f"{family.key}: {len(rows)} accepted, {len(rejected)} rejected", flush=True)
    assignments = {"family": {}, "strategy": {}}
    for row in rows:
        if row["family"] in reserved:
            raise ValueError(f"Family leakage: {row['family']}")
        for field, groups in assignments.items():
            if groups.setdefault(row[field], row["split"]) != row["split"]:
                raise ValueError(f"{field} leakage: {row[field]}")
    findings = audit(rows, benchmarks)
    if frozen_hashes() != hashes:
        raise ValueError("Frozen inputs changed during the build.")
    write_jsonl(output / "rejected.jsonl", rejected)
    if any(item["cross_partition"] for item in findings):
        (output / "leakage.json").write_text(json_text(findings) + "\n", encoding="utf-8")
        raise ValueError("Cross-partition similarity requires review. See leakage.json.")
    partitions = {split: [row for row in rows if row["split"] == split] for split in ("train", "validation")}
    for split, selected in partitions.items():
        write_jsonl(output / f"{split}.jsonl", selected)
    report = {
        "frozen_sha256": hashes, "accepted": len(rows), "rejected": len(rejected),
        "families": len(assignments["family"]), "strategies": len(assignments["strategy"]),
        "splits": {split: dict(Counter(row["task"] for row in selected)) for split, selected in partitions.items()},
        "split_families": {split: len({row["family"] for row in selected}) for split, selected in partitions.items()},
        "complexity": dict(Counter(row["complexity"] for row in rows)),
        "multi_component": sum(row["validation"]["component_count"] > 1 for row in rows),
        "parametric_alternative_verified": sum("alternative" in row["validation"] for row in rows),
        "engineering_checks": dict(Counter(check["kind"] for row in rows
                                           for check in row["validation"]["checks"]
                                           + row["validation"].get("alternative", {}).get("checks", []))),
        "repair_types": dict(Counter(row["provenance"].get("repair_fault") or "pilot"
                                     for row in rows if row["task"] == "repair")),
        "source_and_instruction_audit": {"threshold": 0.9, "cross_family_matches": findings},
        "sha256": {file: fingerprint(output / file) for file in ("train.jsonl", "validation.jsonl", "rejected.jsonl")},
    }
    (output / "report.json").write_text(json_text(report) + "\n", encoding="utf-8")
    print(json_text(report))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    import os

    if os.getuid() != 65534 or not (Path("/") / ".dockerenv").is_file():
        raise SystemExit("Use autobuild.ps1 with the isolated Phase 3B image.")
    build(args.output)


if __name__ == "__main__":
    main()
