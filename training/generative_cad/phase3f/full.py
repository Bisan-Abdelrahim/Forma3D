"""Build immutable V2 expansion batches inside the existing isolated CAD worker."""

import argparse
from collections import Counter
from hashlib import sha256
import os
from pathlib import Path

from backend.generative_cad.runner import ScadError

from ..contract import strict_json
from ..dataset import read_jsonl, write_jsonl
from ..phase3c.build import fingerprint
from ..phase3d.data import ROOT, verify_files
from ..phase3d.workflow import save_json
from ..verification import RenderCache
from .build import events, guard, topology_signature
from .recipes import exercises, independent_exercises

VERSION = "v2-full-1"
APPROVED = ROOT / "phase3f/data"
APPROVED_SHA = "e13de9a69044ac1f88e8ad78d87faef8452dcdda62450057c4ae5d5d96aca8d6"


def holdouts():
    return [row for path in ("data/test.jsonl", "phase3b/data/english-eval.jsonl")
            for row in read_jsonl(ROOT / path)]


def signatures():
    return {topology_signature(strict_json(row["messages"][-1]["content"])) for row in holdouts()}


def implementation_hash():
    digest = sha256()
    for path in ("recipes.py", "full.py", "build.py", "checks.py", "fixtures.py"):
        digest.update((Path(__file__).parent / path).read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()


def build_batch(output, batch, resume=None):
    protected = verify_files()
    cache = RenderCache(capacity=6)
    reserved = signatures()
    rows, negatives, rejected = [], [], []
    retry = None
    original = None
    if resume:
        original = verify_batch(resume, batch)
        rows = list(read_jsonl(resume / "records.jsonl"))
        negatives = list(read_jsonl(resume / "negatives.jsonl"))
        # Completed recipe IDs are sealed by the checkpoint hash.
        retry = {row["recipe"] for row in negatives}
    for item, group, split in [*exercises(batch), *independent_exercises(batch)]:
        if retry is not None and item.key in retry:
            continue
        try:
            if topology_signature(item.design(item.start)) in reserved:
                raise ValueError("Frozen benchmark operation signature overlap.")
            accepted, negative = events(cache, item, split)
        except (ScadError, ValueError) as error:
            rejected.append({"recipe": item.key, "reason": str(error), "status": getattr(error, "code", "fixture_failed")})
            continue
        for row in accepted:
            row["family"] = f"v2_{group}"
            row["strategy"] = f"v2_{item.strategy}"
            row["provenance"].update({"batch": batch, "recipe": item.key,
                                      "arrangement": item.key.removeprefix(item.strategy + "_")})
        rows.extend(accepted)
        negatives.append({"recipe": item.key, **negative})
    if protected != verify_files():
        raise ValueError("Protected files changed during the build.")
    files = {"records.jsonl": rows, "negatives.jsonl": negatives, "rejected.jsonl": rejected}
    for path, records in files.items():
        write_jsonl(output / path, records)
    report = {"version": VERSION, "batch": batch, "implementation_sha256": implementation_hash(),
              "accepted": len(rows), "tasks": dict(Counter(row["task"] for row in rows)),
              "negative_fixtures": len(negatives), "rejected": len(rejected),
              "sha256": {path: fingerprint(output / path) for path in files}}
    if original:
        report["resumed_checkpoint"] = fingerprint(resume / "batch.json")
    save_json(output / "batch.json", report)
    print(batch, report["tasks"], "rejected", len(rejected), flush=True)


def verify_batch(path, expected):
    report = strict_json((path / "batch.json").read_text(encoding="utf-8"))
    if report["version"] != VERSION or report["batch"] != expected:
        raise ValueError(f"Wrong checkpoint batch: {path}")
    if set(report["sha256"]) != {"records.jsonl", "negatives.jsonl", "rejected.jsonl"}:
        raise ValueError(f"Unexpected checkpoint files: {path}")
    for name,digest in report["sha256"].items():
        if fingerprint(path / name) != digest:
            raise ValueError(f"Checkpoint fingerprint mismatch: {path / name}")
    return report


def merge(output, checkpoints, history=()):
    protected = verify_files()
    if fingerprint(APPROVED / "report.json") != APPROVED_SHA:
        raise ValueError("The approved V2 review report changed.")
    approved = strict_json((APPROVED / "report.json").read_text(encoding="utf-8"))
    for name,digest in approved["sha256"].items():
        if fingerprint(APPROVED / name) != digest:
            raise ValueError(f"The approved V2 file changed: {name}")
    if len(checkpoints) != 4:
        raise ValueError("Supply four completed batch directories in order.")
    reports = [verify_batch(path, i) for i,path in enumerate(checkpoints,1)]
    baseline = [row for name in ("train.jsonl","validation.jsonl") for row in read_jsonl(APPROVED / name)]
    expansion = [row for path in checkpoints for row in read_jsonl(path / "records.jsonl")]
    for row in expansion:
        if row["family"] == "v2_double_nose":
            # The rounded hull stock shares close source patterns with filleted stock.
            row["split"] = "validation"
    negatives = list(read_jsonl(APPROVED / "negative-fixtures.jsonl"))
    negatives += [row for path in checkpoints for row in read_jsonl(path / "negatives.jsonl")]
    rejected = [row for path in checkpoints for row in read_jsonl(path / "rejected.jsonl")]
    rows = sorted(baseline + expansion, key=lambda row: row["sample_id"])
    audit = guard(rows, holdouts(), contextual_edits=True)
    conversations = {tuple(message["content"] for message in row["messages"]) for row in rows}
    if len(conversations) != len(rows):
        raise ValueError("Identical supervised conversations.")
    bad_hints = [row["sample_id"] for row in rows if row["task"] == "generate"
                 and "component_ids" in strict_json(row["messages"][1]["content"])]
    if bad_hints:
        raise ValueError(f"Generation hints leaked into prompts: {bad_hints}")
    output.mkdir(parents=True, exist_ok=False)
    splits = {}
    for split in ("train","validation"):
        selected = [row for row in rows if row["split"] == split]
        write_jsonl(output / f"{split}.jsonl", selected)
        splits[split] = {"count": len(selected), "families": len({row["family"] for row in selected}),
                         "tasks": dict(Counter(row["task"] for row in selected))}
    write_jsonl(output / "negative-fixtures.jsonl", sorted(negatives,key=lambda row: row.get("recipe",row["family"])))
    write_jsonl(output / "rejected.jsonl", sorted(rejected,key=lambda row: row["recipe"]))
    accepted_recipes = {row["recipe"] for row in negatives if "recipe" in row}
    correction_log = []
    for i,path in enumerate(history,1):
        checkpoint = verify_batch(path,i)
        correction_log.extend({"batch":i,"original_checkpoint_sha256":fingerprint(path / "batch.json"),
                               **row,"disposition":"revalidated" if row["recipe"] in accepted_recipes else "excluded"}
                              for row in read_jsonl(path / "rejected.jsonl"))
        if checkpoint["rejected"] != sum(row["batch"] == i for row in correction_log):
            raise ValueError(f"Rejection history count mismatch: {path}")
    write_jsonl(output / "review-history.jsonl", correction_log)
    passed = Counter(check["kind"] for row in rows for check in
                     row["validation"]["checks"] + row["validation"]["alternative"]["checks"] if check["passed"])
    report = {"version": VERSION, "protected_sha256": protected, "approved_report_sha256": APPROVED_SHA,
              "accepted": len(rows), "expanded": len(expansion), "splits": splits, "batches": reports,
              "families": len({row["family"] for row in rows}), "strategies": len({row["strategy"] for row in rows}),
              "complexity": dict(Counter(row["complexity"] for row in rows)),
              "multi_component": sum(row["validation"]["component_count"] > 1 for row in rows),
              "alternatives_verified": sum("alternative" in row["validation"] for row in rows),
              "negative_fixtures": len(negatives), "rejected_recipes": len(rejected),
              "historical_rejections": len(correction_log),
              "passing_assertions": dict(passed), "audit": audit,
              "sha256": {name: fingerprint(output / name) for name in
                         ("train.jsonl","validation.jsonl","negative-fixtures.jsonl","rejected.jsonl","review-history.jsonl")}}
    save_json(output / "report.json", report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    batch = sub.add_parser("batch")
    batch.add_argument("output", type=Path)
    batch.add_argument("batch", type=int, choices=(1,2,3,4))
    batch.add_argument("--resume", type=Path)
    release = sub.add_parser("merge")
    release.add_argument("output", type=Path)
    release.add_argument("checkpoints", nargs=4, type=Path)
    release.add_argument("--history", nargs=4, type=Path, default=())
    args = parser.parse_args()
    if args.command == "batch":
        if getattr(os,"getuid",lambda:None)() != 65534 or not Path("/.dockerenv").is_file():
            raise SystemExit("Use the isolated expansion wrapper.")
        build_batch(args.output,args.batch,args.resume)
    else:
        merge(args.output,args.checkpoints,args.history)


if __name__ == "__main__":
    main()
