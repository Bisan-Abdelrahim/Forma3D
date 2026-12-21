"""Audit the immutable bilingual pilot and revalidate authored targets and failures."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path

from backend.generative_cad.runner import ScadError, discover_executable
from ..contract import json_text, normalize, strict_json
from ..dataset import SPLITS, read_jsonl, validate_partitions
from ..pilot import CASES
from ..verification import RenderCache, verify
from .score import check_frozen


def audit(data):
    check_frozen(data / "test.jsonl")
    near_duplicates = validate_partitions(CASES)
    discover_executable()
    checks = Counter()
    coverage = Counter()
    parameters = Counter()
    faults = Counter()
    changes = Counter()
    family_strategies = {}
    families = defaultdict(set)
    exact_chats = set()
    targets = set()
    cache = RenderCache()
    failures = []
    weak_coverage = defaultdict(list)
    sample_ids = set()
    observed_faults = {}
    for split in SPLITS:
        for row in read_jsonl(data / f"{split}.jsonl"):
            family, task, key = (row[field] for field in ("family", "task", "sample_id"))
            if key in sample_ids or row["split"] != split:
                raise ValueError(f"Invalid sample ID or split: {key}")
            sample_ids.add(key)
            family_strategies[family] = row["strategy"]
            msg = row["messages"]
            if [item["role"] for item in msg] != ["system", "user", "assistant"]:
                raise ValueError(f"Invalid roles for {key}")
            chat = json_text(msg)
            if chat in exact_chats:
                raise ValueError(f"Exact duplicate chat {key}")
            exact_chats.add(chat)
            families[family].add(split)
            source, target = strict_json(msg[1]["content"]), strict_json(msg[2]["content"])
            target_text = json_text(target)
            targets.add(target_text)
            parameters.update(param["type"] for param in target["parameters"])
            coverage.update((f"split:{split}", f"language:{row['language']}", f"task:{task}",
                             f"complexity:{'assembly' if len(target['components']) > 1 else 'single_solid'}"))
            if row["requirements"]["manual_review"]:
                coverage["manual_review"] += 1
            kinds = [rule["kind"] for rule in row["requirements"]["assertions"]]
            checks.update(kinds)
            if "segment_hits" not in kinds and "gap" not in kinds and "unchanged" not in kinds:
                weak_coverage["dimensions_and_count_only"].append(key)
            try:
                previous = None
                if task == "modify":
                    prior = source["design"]
                    previous = {component["id"]: component for component in cache.render(normalize(prior, family))["components"]}
                    changes["parameter_value"] += target["parameters"] != prior["parameters"]
                    changes["scad_source"] += target["source"] != prior["source"] or any(
                        new.get("source") != old.get("source") or new.get("module") != old.get("module")
                        for old, new in zip(prior["components"], target["components"])
                    )
                    changes["placement"] += any(new.get("transform") != old.get("transform")
                                                for old, new in zip(prior["components"], target["components"]))
                if task == "repair":
                    try:
                        cache.render(normalize(source["design"], family))
                    except ScadError as error:
                        if error.code != source["execution_feedback"]["code"]:
                            raise ValueError(f"Expected {source['execution_feedback']['code']}, observed {error.code}") from error
                        faults[error.code] += 1
                        observed_faults[key] = error.code
                    else:
                        raise ValueError("Negative fixture unexpectedly rendered.")
                result = cache.render(normalize(target, family, 2 if task == "modify" else 1))
                assertions = verify(result, row["requirements"]["assertions"], previous)
                if not all(result["passed"] for result in assertions):
                    failures.append({"sample": key, "assertion_failures": [result for result in assertions if not result["passed"]]})
            except (ScadError, ValueError) as error:
                failures.append({"sample": key, "error": str(error)})
    if any(len(splits) != 1 for splits in families.values()):
        raise ValueError("A family crosses the frozen splits.")
    return {
        "dataset_sha256": {split: sha256((data / f"{split}.jsonl").read_bytes()).hexdigest() for split in SPLITS},
        "sample_count": len(sample_ids), "distinct_design_bodies": len(targets),
        "validated_references": len(sample_ids) - len(failures), "families": len(families),
        "named_strategies": len(set(family_strategies.values())), "cross_split_near_duplicates": near_duplicates,
        "coverage": dict(coverage), "assertion_counts": dict(checks), "parameter_types": dict(parameters),
        "modification_changes": dict(changes), "negative_fixture_counts": dict(faults),
        "negative_fixture_observations": observed_faults, "weak_coverage": dict(weak_coverage),
        "failures": failures,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    report = audit(args.data)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json_text(report) + "\n", encoding="utf-8")
    print(json_text({key: report[key] for key in ("sample_count", "validated_references", "negative_fixture_counts", "failures")}))
    raise SystemExit(bool(report["failures"]))
