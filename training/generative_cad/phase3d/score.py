"""Score the predeclared Phase 3D development subset in the Phase 3B container."""
import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.generative_cad.runner import ScadError

from ..contract import normalize, strict_json
from ..dataset import read_jsonl, write_jsonl
from ..evaluate import score
from ..phase3c.build import ASSEMBLIES, CASES, SOLIDS, render_checks, rules
from ..verification import RenderCache
from .data import ROOT, development_subset, verify_files


def check_alternatives(records, predictions, scored):
    cache = RenderCache()
    authored = {family.key: family for family in [*SOLIDS, *ASSEMBLIES]}
    pilot = {case["family"]: case for case in CASES}
    for row in records:
        sample = row["sample_id"]
        alternative = row["validation"]["alternative"]
        key, override = alternative["id"], alternative["value"]
        result = {"sample_id": sample, "parameter": key, "override": override, "passed": False}
        if not scored[sample]["geometry_valid"]:
            yield {**result, "status": "primary_geometry_unavailable"}
            continue
        design = strict_json(predictions[sample]["text"])
        goal = strict_json(row["messages"][-1]["content"])
        parameter = next((item for item in design["parameters"] if item["id"] == key), None)
        if parameter is None or parameter.get("type") != "number":
            yield {**result, "status": "released_numeric_parameter_missing"}
            continue
        if parameter["value"] == override:
            yield {**result, "status": "already_at_override_value"}
            continue
        if row["family"] in authored:
            family = authored[row["family"]]
            option = (len(goal["components"]) > 2 if family.extra_edit
                      else next(item["value"] for item in goal["parameters"] if item["id"] == "include_feature"))
            expected = rules(family, override, option)
        else:
            case = pilot[row["family"]]
            expected = case["checks"] if row["task"] == "modify" else case["modified_checks"]
        try:
            prior = {part["id"]: part for part in cache.render(normalize(design, row["family"]))["components"]}
            parameter["value"] = override
            _, checks = render_checks(cache, row["family"], design, expected, prior)
        except ScadError as error:
            yield {**result, "status": error.code, "error": str(error)}
            continue
        yield {**result, "status": "scored", "passed": all(check["passed"] for check in checks), "checks": checks}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("predictions", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if getattr(os, "getuid", lambda: None)() != 65534 or not Path("/.dockerenv").is_file():
        raise SystemExit("Run score-isolated.ps1 with the Phase 3B scorer image.")
    verify_files()
    records = development_subset(list(read_jsonl(ROOT / "phase3c/data/validation.jsonl")))
    with TemporaryDirectory() as temp:
        subset = Path(temp) / "development.jsonl"
        write_jsonl(subset, records)
        print(score(subset, args.predictions, args.output, check_preview=render_checks))
    predictions = {row["sample_id"]: row for row in read_jsonl(args.predictions)}
    scored = {row["sample_id"]: row for row in read_jsonl(args.output)}
    write_jsonl(args.output.with_suffix(".parameters.jsonl"), check_alternatives(records, predictions, scored))


if __name__ == "__main__":
    main()
