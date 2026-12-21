"""Score the frozen bilingual cases and supplemental engineering diagnostics."""

import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import math
from pathlib import Path

from backend.generative_cad.runner import ScadError, discover_executable
from ..contract import json_text, normalize, strict_json
from ..dataset import read_jsonl, write_jsonl
from ..evaluate import score_record, summary
from ..verification import RenderCache


FROZEN_TEST_SHA256 = "a52498012dd77b704ed40bcb52d644c2f8f4ab22572cc3f0a544a6965a6ca4a0"
METRICS = (
    "json_valid", "manifest_valid", "openscad_syntax_valid", "execution_success",
    "geometry_valid", "component_count_correct", "component_correct",
    "dimensions_correct", "parameter_correct", "parameter_drives_geometry",
    "placement_correct", "unchanged_requirements_preserved", "automatic_requirements_pass",
    "modification_success", "repair_render_recovered", "repair_success",
)


def check_frozen(dataset):
    digest = sha256(Path(dataset).read_bytes()).hexdigest()
    if digest != FROZEN_TEST_SHA256:
        raise ValueError(f"Frozen bilingual benchmark SHA-256 differs: {digest}")
    return digest


def measure_parameter(manifest, reference, task):
    matches = [param for param in manifest["parameters"] if (
        param["type"] == "number" and math.isclose(param["value"], reference["value"], abs_tol=0.05, rel_tol=0)
    )]
    same_id = next((param for param in matches if param["id"] == reference["id"]), None)
    if same_id is not None:
        return same_id
    # Creation permits a uniquely matched alternative name. Edits retain IDs.
    return matches[0] if task == "generate" and len(matches) == 1 else None


def probe_parameter(cache, manifest, parameter, current):
    value = parameter["value"]
    minimum, maximum = parameter.get("min", -1_000_000), parameter.get("max", 1_000_000)
    alternatives = [candidate for candidate in (value + 1, value - 1, maximum, minimum)
                    if minimum <= candidate <= maximum and 0.05 < abs(candidate - value) <= 1]
    if not alternatives:
        return {"passed": False, "parameter": parameter["id"], "reason": "no measurable allowed override"}
    override = alternatives[0]
    changed = deepcopy(manifest)
    next(param for param in changed["parameters"] if param["id"] == parameter["id"])["value"] = override
    try:
        alternate = cache.render(changed)
    except ScadError as error:
        return {"passed": False, "parameter": parameter["id"], "override": override,
                "reason": error.code, "error": str(error)}
    def heights(preview):
        return {item["id"]: item["mesh"]["geometry"]["dimensions_mm"]["z"] for item in preview["components"]}
    before, after = heights(current), heights(alternate)
    deltas = {key: round(after[key] - before[key], 5) for key in before}
    passed = all(math.isclose(delta, override - value, abs_tol=0.05, rel_tol=0) for delta in deltas.values())
    return {"passed": passed, "parameter": parameter["id"], "override": override, "z_deltas_mm": deltas}


def check_placement(manifest, task):
    jaw = next((component for component in manifest["components"] if component["id"] == "jaw_b"), None)
    if jaw is None:
        return False
    translation, rotation = (jaw["transform"][key] for key in ("translation", "rotation"))
    angles = all(abs((actual - wanted + 180) % 360 - 180) <= 0.05
                 for actual, wanted in zip(rotation, (0, 0, 180)))
    # Y=34 is an authored default, not a creation-prompt requirement.
    return angles and abs(translation[0] - 40) <= 0.05 and (task != "modify" or abs(translation[1] - 40) <= 0.05)


def check_preservation(detail):
    if not detail["geometry_valid"]:
        return None
    checks = []
    for check in detail["checks"]:
        if check["kind"] == "dimensions":
            actual, expected = check.get("actual"), check.get("expected")
            checks.append(bool(actual and all(abs(a - b) <= 0.05 for a, b in zip(actual[:2], expected[:2]))))
        elif check["kind"] in {"segment_hits", "unchanged"}:
            checks.append(check["passed"])
    if detail.get("unchanged_declared_pose") is not None:
        checks.append(detail["unchanged_declared_pose"])
    return all(checks) if checks else None


def assess(row, prediction, cache):
    detail = score_record(row, prediction, cache)
    target = strict_json(row["messages"][-1]["content"])
    complexity = "assembly" if len(target["components"]) > 1 else "single_solid"
    detail.update({"family": row["family"], "complexity": complexity, "expected_component_count": len(target["components"]),
                   "observed_component_count": None, "component_count_correct": False, "dimensions_correct": None,
                   "parameter_correct": False, "parameter_drives_geometry": None,
                   "placement_correct": False if complexity == "assembly" else None,
                   "unchanged_requirements_preserved": None, "modification_success": None,
                   "repair_render_recovered": None, "repair_success": None})
    for key in ("input_tokens", "cuda_peak_allocated_bytes", "cuda_peak_reserved_bytes"):
        if prediction and key in prediction:
            detail[key] = prediction[key]
    categories = []
    if detail["status"] == "invalid_json" and detail.get("hit_token_limit"):
        categories.append("truncated_json")
    elif detail["status"] != "scored":
        categories.append("openscad_syntax_error" if detail["openscad_syntax_valid"] is False else detail["status"])
    if detail["manifest_valid"]:
        manifest = normalize(strict_json(prediction["text"]), row["family"], 2 if row["task"] == "modify" else 1)
        detail["observed_component_count"] = len(manifest["components"])
        detail["component_count_correct"] = len(manifest["components"]) == len(target["components"])
        if not detail["component_count_correct"]:
            categories.append("incorrect_component_count")
        elif not detail["component_correct"]:
            categories.append("incorrect_component_identity")
        parameter = measure_parameter(manifest, target["parameters"][0], row["task"])
        detail["parameter_correct"] = parameter is not None
        if parameter is None:
            categories.append("incorrect_or_missing_parameter")
        if complexity == "assembly":
            detail["placement_correct"] = check_placement(manifest, row["task"])
            if row["task"] == "modify":
                detail["unchanged_declared_pose"] = check_placement(manifest, "generate")
            if not detail["placement_correct"]:
                categories.append("incorrect_declared_placement")
        if detail["geometry_valid"] and detail["component_correct"] and parameter is not None:
            probe = probe_parameter(cache, manifest, parameter, cache.render(manifest))
            detail["parameter_probe"] = probe
            detail["parameter_drives_geometry"] = probe["passed"]
            if not probe["passed"]:
                categories.append("incorrect_parameter_dependency")
    dimensions = [check["passed"] for check in detail["checks"] if check["kind"] == "dimensions"]
    if dimensions:
        detail["dimensions_correct"] = all(dimensions)
    for check in detail["checks"]:
        if not check["passed"]:
            categories.append({"dimensions": "incorrect_dimensions", "gap": "incorrect_assembly_relationship",
                               "segment_hits": "failed_sampled_feature", "unchanged": "changed_preserved_part",
                               "components": "component_identity_check_failed"}.get(check["kind"], "failed_engineering_assertion"))
    if row["task"] == "modify":
        detail["unchanged_requirements_preserved"] = check_preservation(detail)
        detail["modification_success"] = detail["automatic_requirements_pass"]
        if detail["unchanged_requirements_preserved"] is False:
            categories.append("failed_preservation_check")
    if row["task"] == "repair":
        detail["repair_render_recovered"] = detail["geometry_valid"]
        detail["repair_success"] = detail["automatic_requirements_pass"]
        if not detail["repair_render_recovered"]:
            categories.append("repair_did_not_recover_valid_geometry")
        elif not detail["repair_success"]:
            categories.append("repair_lost_engineering_requirements")
    detail["failure_categories"] = list(dict.fromkeys(categories))
    return detail


def metrics(rows):
    result = {}
    for key in METRICS:
        measured = [row[key] for row in rows if row[key] is not None]
        result[key] = {"passed": sum(value is True for value in measured), "measured": len(measured), "total": len(rows)}
    return result


def summarize(rows):
    errors = [check["max_abs_error_mm"] for row in rows for check in row["checks"]
              if check["kind"] == "dimensions" and check.get("max_abs_error_mm") is not None]
    return {
        "cases": len(rows), "predictions": sum(row["status"] != "missing" for row in rows),
        "generated_completions": sum("output_tokens" in row for row in rows),
        "token_cap_hits": sum(bool(row.get("hit_token_limit")) for row in rows),
        "metrics": metrics(rows),
        "breakdowns": {
            dimension: {label: metrics([row for row in rows if row[dimension] == label])
                        for label in sorted({row[dimension] for row in rows})}
            for dimension in ("task", "language", "complexity", "family")
        },
        "dimension_max_abs_error_mm": summary(errors),
        "failure_categories": dict(Counter(code for row in rows for code in row["failure_categories"])),
        "manual_review_cases": sum(bool(row["manual_review"]) for row in rows),
        **{metric: summary([row[metric] for row in rows if metric in row])
           for metric in ("input_tokens", "output_tokens", "generation_seconds",
                          "cuda_peak_allocated_bytes", "cuda_peak_reserved_bytes")},
    }


def score(dataset, predictions, output):
    digest = check_frozen(dataset)
    discover_executable()
    rows = list(read_jsonl(dataset))
    ids = {row["sample_id"] for row in rows}
    indexed = {}
    for prediction in read_jsonl(predictions):
        key = prediction["sample_id"]
        if key not in ids or key in indexed:
            raise ValueError(f"Unexpected or duplicate prediction: {key}")
        indexed[key] = prediction
    run = Path(predictions).with_suffix(".run.json")
    metadata = strict_json(run.read_text(encoding="utf-8")) if run.is_file() else None
    if metadata and metadata["dataset_sha256"] != digest:
        raise ValueError("Inference metadata does not match the frozen benchmark.")
    cache = RenderCache()
    results = [assess(row, indexed.get(row["sample_id"]), cache) for row in rows]
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    write_jsonl(output, results)
    report = {"dataset_sha256": digest, "run": metadata, **summarize(results)}
    output.with_suffix(".summary.json").write_text(json_text(report) + "\n", encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("predictions", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--isolated", action="store_true", required=True)
    args = parser.parse_args()
    report = score(args.dataset, args.predictions, args.output)
    print(json_text({key: report[key] for key in ("cases", "predictions", "token_cap_hits", "metrics")}))


if __name__ == "__main__":
    main()
