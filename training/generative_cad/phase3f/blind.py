"""Validate privately authored holdout references in the isolated OpenSCAD worker."""

import argparse
from collections import Counter
from copy import deepcopy
import os
from pathlib import Path
import re

from backend.generative_cad.runner import ScadError

from ..contract import chat, normalize, strict_json
from ..dataset import read_jsonl
from ..phase3c.build import assert_passed, audit, fingerprint
from ..phase3d.workflow import save_json
from ..verification import RenderCache
from .checks import validate
from .full import holdouts, topology_signature


def check_reference(cache, row):
    case = row["sample_id"]
    task = row["task"]
    previous = row.get("previous")
    target = row["target"]
    assertions = row["assertions"]
    types = {rule["kind"] for rule in assertions}
    if not {"components", "dimensions"}.issubset(types) or not types & {"section", "segment_hits", "bounds", "gap"}:
        raise ValueError("Provide component, dimension, and functional geometry assertions.")
    if not row.get("manual_review"):
        raise ValueError("List manual engineering checks.")
    prior = None
    if task == "modify":
        if not previous:
            raise ValueError("A modification needs its starting design.")
        prior = {part["id"]: part for part in cache.render(normalize(previous, case))["components"]}
        if not row.get("preservation_note"):
            raise ValueError("Describe which features or components must survive the edit.")
    parts, results = validate(cache, case, target, assertions, prior)
    assert_passed(results)
    alternative = row["alternative"]
    alternative_types = {rule["kind"] for rule in alternative["assertions"]}
    if "dimensions" not in alternative_types or not alternative_types & {"section","segment_hits","bounds","gap"}:
        raise ValueError("Alternative settings need dimension and functional geometry assertions.")
    variant = deepcopy(target)
    matches = [entry for entry in variant["parameters"] if entry["id"] == alternative["id"]]
    if len(matches) != 1 or matches[0]["value"] == alternative["value"]:
        raise ValueError("An alternative must change exactly one exposed parameter.")
    matches[0]["value"] = alternative["value"]
    new_parts, results = validate(cache, case, variant, alternative["assertions"], parts)
    assert_passed(results)
    if [p["mesh"]["geometry"] for p in parts.values()] == [p["mesh"]["geometry"] for p in new_parts.values()]:
        raise ValueError("Parameter override did not change geometry measurements.")
    if task == "repair":
        if not previous:
            raise ValueError("A repair needs its original fault.")
        try:
            _, checks = validate(cache, case, previous, assertions)
        except ScadError as error:
            if error.code in {"timeout", "executable_unavailable", "output_limit"}:
                raise
            if row.get("expected_repair_failure") != error.code:
                raise ValueError(f"Original fault differs: {error.code}") from error
        else:
            if all(check["passed"] for check in checks) or row.get("expected_repair_failure") != "engineering_assertion_failed":
                raise ValueError("The original design must fail for the declared reason.")


def freeze(cases, data, output):
    release = strict_json((data / "report.json").read_text(encoding="utf-8"))
    for filename in ("train.jsonl","validation.jsonl"):
        if fingerprint(data/filename) != release["sha256"][filename]:
            raise ValueError(f"Development fingerprint mismatch: {filename}")
    public = [row for name in ("train.jsonl","validation.jsonl") for row in read_jsonl(data/name)] + holdouts()
    private = list(read_jsonl(cases))
    if not 30 <= len(private) <= 50 or len({row["sample_id"] for row in private}) != len(private):
        raise ValueError("Provide 30–50 unique private cases.")
    counts = Counter(row["task"] for row in private)
    if set(counts) != {"generate","modify","repair"} or counts["generate"] < 15 or min(counts.values()) < 5:
        raise ValueError("Include at least 15 generation cases and at least five of each remaining task.")
    public_families = {row["family"].casefold() for row in public}
    if len({row["family"].casefold() for row in private}) < 20:
        raise ValueError("Use at least twenty independent engineering families.")
    public_structures = {topology_signature(strict_json(row["messages"][-1]["content"])) for row in public}
    prepared = []
    for row in private:
        if row["family"].casefold() in public_families:
            raise ValueError(f"Public family overlap: {row['sample_id']}")
        if row["language"] != "en" or not row["instruction"].strip() or re.search(r"[\u0600-\u06ff]",row["instruction"]):
            raise ValueError(f"English instructions are required: {row['sample_id']}")
        if topology_signature(row["target"]) in public_structures and not row.get("structural_review"):
            raise ValueError(f"Shared operation skeleton requires an independent review note: {row['sample_id']}")
        prepared.append({**row,"split":"private","messages":chat(row["task"],row["instruction"],target=row["target"])})
    prepared_ids = {row["sample_id"] for row in prepared}
    if any(match["cross_partition"] and prepared_ids.intersection(match["samples"]) for match in audit(public,prepared)):
        raise ValueError("A private case is too lexically similar to public material.")
    cache = RenderCache(capacity=6)
    for row in private:
        try:
            check_reference(cache,row)
        except (ScadError, ValueError) as error:
            raise ValueError(f"{row['sample_id']}: {error}") from error
    with output.open("x",encoding="utf-8") as stream:
        import json

        json.dump({"version":"v2-private-1","case_count":len(private),"tasks":dict(counts),
                   "private_cases_sha256":fingerprint(cases),
                   "development_report_sha256":fingerprint(data/"report.json")},stream,sort_keys=True)
        stream.write("\n")


def main():
    if getattr(os,"getuid",lambda:None)() != 65534 or not Path("/.dockerenv").is_file():
        raise SystemExit("Use the independent isolated blind-validation wrapper.")
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("cases",type=Path)
    cli.add_argument("data",type=Path)
    cli.add_argument("output",type=Path)
    freeze(**vars(cli.parse_args()))


if __name__ == "__main__":
    main()
