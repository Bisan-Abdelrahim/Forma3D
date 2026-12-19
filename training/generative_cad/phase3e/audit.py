"""Check frozen evaluation inputs and summarize per-case geometry evidence."""

import argparse
from collections import Counter
from pathlib import Path
from statistics import median

from ..contract import strict_json
from ..dataset import read_jsonl, source_signature
from ..phase3d.data import FINGERPRINTS, ROOT, REVISION, verify_files
from ..phase3d.workflow import save_json


def preflight():
    verify_files()
    results = ROOT / "phase3b/results"
    baseline, stage3 = [strict_json((results / f"{name}.run.json").read_text(encoding="utf-8"))
                        for name in ("base", "stage3")]
    keys = ("requested_revision", "tokenizer", "context_limit", "max_new_tokens", "generation",
            "dataset_sha256", "sample_ids", "torch", "transformers", "dtype")
    if any(baseline[key] != stage3[key] for key in keys) or baseline["requested_revision"] != REVISION:
        raise ValueError("The archived paired protocols differ.")
    development = [row for split in ("train", "validation")
                   for row in read_jsonl(ROOT / "phase3c/data" / f"{split}.jsonl")]
    frozen = [row for path in ("data/test.jsonl", "phase3b/data/english-eval.jsonl")
              for row in read_jsonl(ROOT / path)]
    families = {row["family"] for row in development}
    sources = {source_signature(strict_json(row["messages"][-1]["content"])) for row in development}
    if any(row["family"] in families or source_signature(strict_json(row["messages"][-1]["content"])) in sources
           for row in frozen):
        raise ValueError("A frozen family or canonical program occurs in the development dataset.")


def describe(predictions, scored):
    predicted = {row["sample_id"]: row for row in read_jsonl(predictions)}
    records = list(read_jsonl(scored))
    categories = Counter()
    lines = []
    for row in records:
        prediction = predicted.get(row["sample_id"], {})
        status = row["status"]
        failures = [f"{check['kind']}({check.get('id')})" for check in row.get("checks", [])
                    if not check["passed"]]
        categories.update([status] if status != "scored" else [])
        categories.update(check.split("(")[0] for check in failures)
        if prediction.get("hit_token_limit"):
            categories["hit_token_limit"] += 1
        lines.append({"sample_id": row["sample_id"], "status": status, "requirements_pass": row["automatic_requirements_pass"],
                      "failed_checks": failures, "error": row.get("error"),
                      "protocol_failure_categories": row.get("failure_categories", [])})
    latencies = [item["generation_seconds"] for item in predicted.values() if "generation_seconds" in item]
    peaks = {}
    for key in ("cuda_peak_allocated_bytes", "cuda_peak_reserved_bytes"):
        actual = [item[key] for item in predicted.values() if key in item]
        peaks[key] = max(actual) if actual else None
    return {"cases": lines, "failure_categories": dict(categories), "median_generation_seconds":
            median(latencies) if latencies else None, **peaks}


def comparison_report(directory):
    preflight()
    result = {}
    archived = ROOT / "phase3b/results"
    for benchmark in ("bilingual", "english"):
        result[benchmark] = {}
        for model in ("base", "stage3", "v1"):
            if benchmark == "bilingual" and model != "v1":
                predictions = archived / f"{model}.jsonl"
                scores = archived / "scored" / f"{model}.scored.jsonl"
            else:
                predictions = directory / benchmark / f"{model}.jsonl"
                scores = directory / f"{benchmark}-scores" / f"{model}.scored.jsonl"
            meta = strict_json(predictions.with_suffix(".run.json").read_text(encoding="utf-8"))
            prior = strict_json((archived / "base.run.json").read_text(encoding="utf-8"))
            for key in ("requested_revision", "tokenizer", "context_limit", "max_new_tokens",
                        "generation", "dtype"):
                if meta[key] != prior[key]:
                    raise ValueError(f"Comparison protocol mismatch: {benchmark}/{model}/{key}")
            dataset = "data/test.jsonl" if benchmark == "bilingual" else "phase3b/data/english-eval.jsonl"
            if meta["dataset_sha256"] != FINGERPRINTS[dataset]:
                raise ValueError(f"Dataset mismatch: {benchmark}/{model}")
            detail = describe(predictions, scores)
            if (len(list(read_jsonl(predictions))) != 12 or len(detail["cases"]) != 12
                    or not all("text" in row for row in read_jsonl(predictions))):
                raise ValueError(f"Incomplete generation or scoring: {benchmark}/{model}")
            summary = strict_json(scores.with_suffix(".summary.json").read_text(encoding="utf-8"))
            result[benchmark][model] = {"score": summary, "inference": meta, **detail}
    return result


def comparison_markdown(report):
    lines = ["# Phase 3E frozen benchmark results", "",
             "Counts require every engineering assertion in the corresponding frozen scoring protocol.", ""]
    for benchmark, models in report.items():
        lines += [f"## {benchmark.title()}", "",
                  "| Model | JSON | Valid geometry | Engineering pass | Generation | Modification | Repair | Median s | Peak reserved GiB |",
                  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
        for model, item in models.items():
            summary = item["score"]
            split = summary["breakdowns"]["task"] if benchmark == "bilingual" else summary["by_task"]
            counts = [summary["metrics"][key] for key in ("json_valid", "geometry_valid", "automatic_requirements_pass")]
            counts += [split[task]["automatic_requirements_pass"] for task in ("generate", "modify", "repair")]
            cells = " | ".join(f"{value['passed']}/{value['total']}" for value in counts)
            lines.append(f"| {model} | {cells} | {item['median_generation_seconds']:.2f} | "
                         f"{item['cuda_peak_reserved_bytes'] / 1024**3:.2f} |")
        if benchmark == "bilingual":
            lines += ["", "| Model | English | Arabic (exploratory) |", "| --- | ---: | ---: |"]
            for model, item in models.items():
                by_language = item["score"]["breakdowns"]["language"]
                counts = [by_language[language]["automatic_requirements_pass"] for language in ("en", "ar")]
                cells = " | ".join(f"{value['passed']}/{value['total']}" for value in counts)
                lines.append(f"| {model} | {cells} |")
        lines += ["", "| Case | Base | Stage 3 | V1 |", "| --- | --- | --- | --- |"]
        by_model = [{line["sample_id"]: line for line in item["cases"]} for item in models.values()]
        for sample in by_model[0]:
            outcomes = []
            for model in by_model:
                case = model[sample]
                reasons = case["protocol_failure_categories"] or case["failed_checks"] or [case["status"]]
                outcomes.append("Pass" if case["requirements_pass"] else ", ".join(reasons))
            lines.append(f"| {sample} | {' | '.join(outcomes)} |")
        lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    report = comparison_report(args.directory)
    save_json(args.directory / "comparison-report.json", report)
    (args.directory / "comparison-report.md").write_text(comparison_markdown(report), encoding="utf-8", newline="\n")
