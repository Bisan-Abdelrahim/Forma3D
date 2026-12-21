"""Summarize paired benchmark artifacts without rerunning model inference."""

import argparse
from pathlib import Path

from ..contract import strict_json
from ..dataset import read_jsonl
from .score import FROZEN_TEST_SHA256


COMPARABLE = ("base", "requested_revision", "tokenizer", "dtype", "context_limit",
              "max_new_tokens", "decoding", "sample_ids", "dataset_sha256", "generation",
              "gpu", "cuda_device_total_bytes", "torch", "transformers")
MEASURES = {
    "json_valid": "Strict JSON", "manifest_valid": "Valid manifest",
    "openscad_syntax_valid": "Verified OpenSCAD syntax", "execution_success": "Rendered",
    "geometry_valid": "Validated mesh", "component_count_correct": "Correct component count",
    "component_correct": "Correct component IDs", "dimensions_correct": "Dimensions within tolerance",
    "parameter_correct": "Correct declared parameter", "parameter_drives_geometry": "Override changed expected geometry",
    "placement_correct": "Correct declared placement", "unchanged_requirements_preserved": "Preserved checked edit requirements",
    "automatic_requirements_pass": "Passed frozen engineering checks", "modification_success": "Modification pass",
    "repair_render_recovered": "Recovered valid geometry on repair", "repair_success": "Repair engineering pass",
}


def paired_artifacts(path):
    conditions = ("base", "stage3")
    reports = [strict_json((path / f"{name}.scored.summary.json").read_text(encoding="utf-8")) for name in conditions]
    base, stage = (report["run"] for report in reports)
    if not base or not stage or any(base[key] != stage[key] for key in COMPARABLE):
        raise ValueError("The two run configurations do not match.")
    if base["dataset_sha256"] != FROZEN_TEST_SHA256 or base["adapter"] or not stage["adapter"]:
        raise ValueError("Expected a frozen base and adapted pair.")
    cases = [list(read_jsonl(path / f"{name}.scored.jsonl")) for name in conditions]
    if any([row["sample_id"] for row in condition] != base["sample_ids"] for condition in cases):
        raise ValueError("Scored cases do not match the paired run order.")
    return reports, cases


def count(metric):
    measured = metric["measured"]
    return f'{metric["passed"]}/{measured}' if measured else "—"


def case_text(row):
    label = "Pass" if row["automatic_requirements_pass"] else "Fail"
    causes = ", ".join(code.replace("_", " ") for code in row["failure_categories"])
    if causes:
        label += f" ({causes})"
    tokens, duration = row.get("output_tokens"), row.get("generation_seconds")
    if tokens is not None and duration is not None:
        label += f" · {tokens} tokens, {duration:.1f} s"
    return label


def report(directory):
    reports, cases = paired_artifacts(directory)
    base, stage = reports
    lines = [
        "# Frozen bilingual paired results", "",
        f'Observed completions: base **{base["generated_completions"]}/12**, Stage 3 **{stage["generated_completions"]}/12**.', "",
        "Conditional metrics use the measured denominator. Placement applies to three assembly cases. "
        "The frozen success rows retain the original assertions.", "",
        "| Metric | Qwen base | Stage 3 LoRA |", "| --- | ---: | ---: |",
    ]
    for key, name in MEASURES.items():
        lines.append(f'| {name} | {count(base["metrics"][key])} | {count(stage["metrics"][key])} |')
    lines += ["", "## Per-case output", "", "| Case | Language | Qwen base | Stage 3 LoRA |", "| --- | --- | --- | --- |"]
    for a, b in zip(*cases):
        lines.append(f'| {a["sample_id"]} | {a["language"]} | {case_text(a)} | {case_text(b)} |')
    lines += ["", "## Frozen engineering passes by group", "",
              "| Group | Qwen base | Stage 3 LoRA |", "| --- | ---: | ---: |"]
    for group in ("task", "language", "complexity"):
        for label in base["breakdowns"][group]:
            a = base["breakdowns"][group][label]["automatic_requirements_pass"]
            b = stage["breakdowns"][group][label]["automatic_requirements_pass"]
            lines.append(f"| {group} · {label.replace('_', ' ')} | {count(a)} | {count(b)} |")
    lines += ["", "## Timing, lengths, and allocator peaks", "",
              "| Metric | Qwen base | Stage 3 LoRA |", "| --- | ---: | ---: |"]
    for key, label, stat, unit, scale in (
        ("generation_seconds", "P50 latency", "p50", "s", 1),
        ("generation_seconds", "Total measured latency", None, "s", 1),
        ("output_tokens", "P50 output length", "p50", "tokens", 1),
        ("dimension_max_abs_error_mm", "Max dimension error among measured components", "max", "mm", 1),
        ("cuda_peak_allocated_bytes", "Peak allocated GPU memory", "max", "MiB", 2**20),
        ("cuda_peak_reserved_bytes", "Peak reserved GPU memory", "max", "MiB", 2**20),
    ):
        values = []
        for condition, details in zip(reports, cases):
            value = (condition[key] or {}).get(stat) if stat else sum(row.get(key, 0) for row in details)
            values.append("—" if value is None else f"{value / scale:.2f} {unit}")
        lines.append(f"| {label} | {values[0]} | {values[1]} |")
    lines.append(f'| Output cap reached | {base["token_cap_hits"]} | {stage["token_cap_hits"]} |')
    lines += ["", "The scored JSONL includes per-check errors, actual and expected measurements, and CUDA telemetry. "
              "Language and complexity groups are small and use different prompts. Treat differences as case-level diagnostics.", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scores", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(report(args.scores), encoding="utf-8")
