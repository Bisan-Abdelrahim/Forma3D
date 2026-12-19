"""Build a separately versioned, isolated V2 review batch."""

import argparse
from collections import Counter, defaultdict
from copy import deepcopy
from hashlib import sha256
import os
from pathlib import Path
import re

from backend.generative_cad.runner import ScadError

from ..contract import chat, json_text, normalize, strict_json
from ..dataset import read_jsonl, source_signature, write_jsonl
from ..phase3c.build import MANUAL, assert_passed, audit, fingerprint
from ..phase3d.data import ROOT, verify_files
from ..verification import RenderCache
from .checks import validate
from .fixtures import ASSEMBLIES, EXTENSION_SOLIDS, SOLIDS


def events(cache, item, split):
    original = item.design(item.start)
    edited = item.design(item.end)
    primary_rules, alternate_rules = item.checks(item.start), item.checks(item.end)
    parts, checks = validate(cache, item.key, original, primary_rules)
    assert_passed(checks)
    edited_parts, edited_checks = validate(cache, item.key, edited, alternate_rules)
    assert_passed(edited_checks)
    if [p["mesh"]["geometry"] for p in parts.values()] == [p["mesh"]["geometry"] for p in edited_parts.values()]:
        raise ValueError("Parameter replay did not change geometry measurements.")

    defect = deepcopy(original)
    item.defect(defect)
    wrong_parts, wrong_checks = validate(cache, item.key, defect, primary_rules)
    failed = [check for check in wrong_checks if not check["passed"]]
    if not failed or not wrong_parts or any(check["kind"] in {"components", "dimensions"} for check in failed):
        raise ValueError("Negative fixture must render with valid meshes and pass count and local dimensions while failing an engineering assertion.")

    def row(task, instruction, target, rules, measured, value, replay, previous=None, feedback=None):
        return {
            "sample_id": f"{item.key}.{task}", "family": item.key, "strategy": item.strategy,
            "complexity": item.complexity, "task": task, "split": split, "language": "en",
            "provenance": {"origin": "Original Phase 3F-A engineering exercise", "license": "CC0-1.0"},
            "requirements": {"assertions": rules, "manual_review": MANUAL,
                             "design_assumptions": [item.assumption] if item.assumption else []},
            "validation": {"checks": measured, "component_count": len(target["components"]),
                           "manifest_valid": True, "geometry_valid": True,
                           "alternative": {"id": item.parameter, "value": value, "checks": replay}},
            "messages": chat(task, instruction, target=target, previous=previous, feedback=feedback),
        }

    rows = [row("generate", item.prompt, original, primary_rules, checks, item.end, edited_checks)]
    if item.edit:
        unchanged = [{"kind": "unchanged", "id": rule["id"]} for rule in alternate_rules
                     if rule["kind"] == "dimensions" and rule["id"] in {"mate", "flag"} and rule in primary_rules]
        edit_rules = [*alternate_rules, *unchanged]
        _, measured = validate(cache, item.key, edited, edit_rules, parts)
        assert_passed(measured)
        rows.append(row("modify", item.edit, edited, edit_rules, measured, item.start, checks, previous=original))
    if item.repair:
        feedback = {"code": "engineering_assertion_failed",
                    "failed_checks": [{"kind": check["kind"], "id": check["id"], "observed": check["actual"]}
                                      for check in failed]}
        rows.append(row("repair", item.prompt, original, primary_rules, checks, item.end, edited_checks,
                        previous=defect, feedback=feedback))
    return rows, {"family": item.key, "valid_mesh": True, "rejected": True, "failed_checks": failed,
                  "design": defect}


OPERATIONS = {"cube", "cylinder", "sphere", "circle", "square", "polygon", "polyhedron", "union",
              "difference", "intersection", "hull", "minkowski", "offset", "mirror", "scale", "resize",
              "translate", "rotate", "linear_extrude", "rotate_extrude", "module", "for"}


def topology_signature(design):
    # Drop identifiers and literals, but keep the operation order and block structure.
    tokens = source_signature(design)
    shell = tuple(token for token in tokens if token in OPERATIONS or token in ("{", "}"))
    return (len(design["components"]), shell)


def guard(rows, holdouts, *, contextual_edits=False):
    reserved = {row["family"] for row in holdouts}
    assignments = {"family": {}, "strategy": {}}
    signatures = defaultdict(list)
    sample_ids = set()
    for row in rows:
        if row["sample_id"] in sample_ids or row["family"] in reserved:
            raise ValueError(f"Duplicate sample or held-out family: {row['sample_id']}")
        sample_ids.add(row["sample_id"])
        for field, groups in assignments.items():
            if groups.setdefault(row[field], row["split"]) != row["split"]:
                raise ValueError(f"Partition overlap: {row[field]}")
    lexical_rows = rows
    if contextual_edits:
        lexical_rows = deepcopy(rows)
        for row in lexical_rows:
            request = strict_json(row["messages"][1]["content"])
            if row["task"] == "modify":
                # The starting design is part of an edit request. A short shared edit
                # instruction on a different design is a different supervised input.
                request["instruction"] += " " + json_text(request["design"])
                row["messages"][1]["content"] = json_text(request)
    lexical = audit(lexical_rows, holdouts)
    if any(match["cross_partition"] for match in lexical):
        raise ValueError(f"Cross-partition lexical near-duplicate: {lexical}")
    for row in [*rows, *holdouts]:
        target = strict_json(row["messages"][-1]["content"])
        signatures[topology_signature(target)].append(row)
    structural = [{"sample_ids": [row["sample_id"] for row in group],
                   "families": sorted({row["family"] for row in group})}
                  for group in signatures.values() if len({row["family"] for row in group}) > 1]
    return {"lexical": lexical, "structural_groups": structural,
            "unique_operation_signatures": len({topology_signature(strict_json(row["messages"][-1]["content"])) for row in rows})}


def build(output):
    original_hashes = verify_files()
    rows = []
    for split in ("train", "validation"):
        for row in read_jsonl(ROOT / "phase3c/data" / f"{split}.jsonl"):
            if row["language"] != "en" or row["split"] != split:
                raise ValueError("Unexpected inherited record.")
            if row["task"] == "generate":
                user = strict_json(row["messages"][1]["content"])
                user.pop("component_ids", None)
                row["messages"][1]["content"] = json_text(user)
            rows.append(row)
    inherited = len(rows)
    old_families = {row["family"] for row in rows}
    holdouts = [row for name in ("data/test.jsonl", "phase3b/data/english-eval.jsonl")
                for row in read_jsonl(ROOT / name)]
    heldout_structures = defaultdict(set)
    for row in holdouts:
        heldout_structures[topology_signature(strict_json(row["messages"][-1]["content"]))].add(row["family"])
    positives, negatives, rejected = [], [], []
    cache = RenderCache(capacity=8)
    for index, family in enumerate([*SOLIDS, *ASSEMBLIES, *EXTENSION_SOLIDS]):
        if family.key in old_families:
            raise ValueError(f"Existing family: {family.key}")
        split = "validation" if index % 5 == 4 else "train"
        reserved = heldout_structures.get(topology_signature(family.design(family.start)))
        if reserved:
            rejected.append({"family": family.key, "reason": "Operation signature also occurs in a frozen family.",
                             "code": "frozen_structure_overlap", "benchmark_families": sorted(reserved)})
            continue
        try:
            accepted, negative = events(cache, family, split)
        except (ScadError, ValueError) as error:
            rejected.append({"family": family.key, "reason": str(error), "code": getattr(error, "code", "check_failed")})
            print(f"{family.key}: rejected: {error}", flush=True)
            continue
        positives.extend(accepted)
        negatives.append(negative)
        print(f"{family.key}: accepted {len(accepted)}", flush=True)
    rows.extend(positives)
    write_jsonl(output / "rejected.jsonl", rejected)
    audit_result = guard(rows, holdouts)
    if original_hashes != verify_files():
        raise ValueError("Protected artifacts changed during the build.")
    counts = {}
    for split in ("train", "validation"):
        group = [row for row in rows if row["split"] == split]
        write_jsonl(output / f"{split}.jsonl", group)
        counts[split] = {"count": len(group), "families": len({row["family"] for row in group}),
                         "tasks": dict(Counter(row["task"] for row in group))}
    write_jsonl(output / "negative-fixtures.jsonl", negatives)
    checks = Counter(check["kind"] for row in positives for check in row["validation"]["checks"]
                     + row["validation"]["alternative"]["checks"])
    report = {"version": "v2-review-batch-1", "inherited": inherited, "added": len(positives),
              "accepted": len(rows), "rejected_families": len(rejected), "splits": counts,
              "complexity": dict(Counter(row["complexity"] for row in rows)),
              "families": len({row["family"] for row in rows}), "strategies": len({row["strategy"] for row in rows}),
              "multi_component": sum(row["validation"]["component_count"] > 1 for row in rows),
              "alternative_verified": sum("alternative" in row["validation"] for row in rows),
              "new_assertions": dict(checks), "negative_fixtures_rejected": len(negatives),
              "audit": audit_result, "protected_sha256": original_hashes,
              "sha256": {name: fingerprint(output / name) for name in
                         ("train.jsonl", "validation.jsonl", "rejected.jsonl", "negative-fixtures.jsonl")}}
    (output / "report.json").write_text(json_text(report) + "\n", encoding="utf-8", newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if getattr(os, "getuid", lambda: None)() != 65534 or not Path("/.dockerenv").is_file():
        raise SystemExit("Use the isolated Phase 3F-A build wrapper.")
    build(args.output)


if __name__ == "__main__":
    main()
