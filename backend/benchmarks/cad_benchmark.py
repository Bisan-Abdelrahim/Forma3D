"""Benchmark and regression evaluation harness for Forma3D CAD Agent.

Evaluates separate Development and Held-Out prompt suites (including negative /
geometrically invalid prompts to measure false acceptance rate) against an
independent B-Rep oracle verifier and trimesh watertightness validator.

Supports comparing:
- baseline: original Stage 3 system prompt, unconstrained JSON, legacy agent/repair
- improved: upgraded composition system prompt, strict json_schema decoding,
            generalized verification, duplicate detection, actionable feedback,
            and deterministic requirement repair.
"""

import argparse
import json
import os
import statistics
import time
from copy import deepcopy
from pathlib import Path

from backend import cad_preview as preview
from backend.cad_runtime.agent.cad_agent import CADAgent
from backend.cad_runtime.agent.cad_agent_v34 import (
    CADAgentV34,
    GeometryFeatureVerifierV34,
    RequirementExtractorV34,
)
from backend.cad_runtime.agent.compound_verification import (
    GeometryFeatureVerifierV3,
    RequirementExtractorV3,
)
from backend.cad_runtime.agent.unified_cad_agent import TOOL_SYSTEM
from backend.cad_runtime.exporters.stl_exporter import STLExporter
from backend.cad_runtime.geometry.operation_registry import (
    build_plan_schema,
    build_tool_plan_schema,
)
from backend.cad_runtime.tools.cad_tool_registry import CADToolRegistry
from backend.cad_runtime.validation.plan_repair import repair_plan, validate_plan


BASELINE_SYSTEM_PROMPT = (
    Path(__file__).resolve().parents[1]
    / "forma3d_ai_runtime"
    / "training"
    / "sft_dataset_v4"
    / "system_prompt.txt"
)

DEV_CASES = [
    {
        "id": "dev_01_primitive_box",
        "category": "primitive",
        "expect_valid": True,
        "prompt": "Create a centered box measuring 60 x 40 x 10 mm.",
    },
    {
        "id": "dev_02_centered_hole",
        "category": "centered_hole",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 80 x 60 x 10 mm. Drill a vertical through-hole of diameter 12 mm at the center.",
    },
    {
        "id": "dev_03_offcenter_hole",
        "category": "offcenter_hole",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 80 x 60 x 10 mm. Drill a vertical through-hole of diameter 12 mm at X=15, Y=0.",
    },
    {
        "id": "dev_04_rephrased_offcenter",
        "category": "rephrased_offcenter_hole",
        "expect_valid": True,
        "prompt": "Make a rectangular plate centered at the origin, with dimensions 80 x 60 x 10 mm. Remove a circular opening of 12 mm diameter through its entire thickness at (15, 0) in the XY plane.",
    },
    {
        "id": "dev_05_explicit_boolean",
        "category": "boolean_construction",
        "expect_valid": True,
        "prompt": "Create a rectangular solid named body measuring 80 x 60 x 10 mm, centered at the origin. Create a cylinder named cutter with radius 6 mm and height 20 mm. Move the cutter by [15, 0, 0] mm. Subtract the cutter from the body. Return the body as the final solid.",
    },
    {
        "id": "dev_06_complex_chamfer_slot_hole",
        "category": "complex_multi_op",
        "expect_valid": True,
        "prompt": "Make a 80 x 50 x 10 mm plate. First bevel its four top perimeter edges by 2 mm. Cut a rectangular through-slot measuring 20 x 8 mm at X=-15, Y=0. Also drill a vertical hole of diameter 10 mm at X=20, Y=0.",
    },
    {
        "id": "dev_07_container_drain",
        "category": "hollow_container",
        "expect_valid": True,
        "prompt": "Make an open-top container measuring 50 x 30 x 20 mm with 3 mm walls and a 4 mm floor. Cut a vertical drain of diameter 8 mm at X=5 and Y=-3 through the floor.",
    },
    {
        "id": "dev_08_boss_overlap",
        "category": "cylindrical_boss",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 60 x 40 x 8 mm. Add a cylindrical boss of radius 8 mm and height 15 mm on top of the plate at X=10, Y=0, with 2 mm overlap. Join both objects into one solid.",
    },
    {
        "id": "dev_09_multi_hole",
        "category": "multiple_holes",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 100 x 50 x 8 mm. Drill two vertical through-holes of diameter 8 mm at X=-25, Y=0 and X=25, Y=0.",
    },
    {
        "id": "dev_10_hole_pattern",
        "category": "hole_pattern",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 80 x 60 x 8 mm with a 2x2 rectangular hole pattern of diameter 6 mm, edge_offset_x 10 mm and edge_offset_y 10 mm.",
    },
]

HELDOUT_CASES = [
    {
        "id": "ho_01_primitive_cyl",
        "category": "primitive",
        "expect_valid": True,
        "prompt": "Build a vertical cylinder of diameter 24 mm and height 35 mm.",
    },
    {
        "id": "ho_02_primitive_cone",
        "category": "primitive",
        "expect_valid": True,
        "prompt": "Create a truncated cone with bottom radius 18 mm, top radius 7 mm, and height 28 mm.",
    },
    {
        "id": "ho_03_centered_hole_alt",
        "category": "centered_hole",
        "expect_valid": True,
        "prompt": "Make a 72 x 48 x 9 mm block with a 10 mm vertical hole in the middle.",
    },
    {
        "id": "ho_04_offcenter_hole_alt",
        "category": "offcenter_hole",
        "expect_valid": True,
        "prompt": "Build a centered plate of 95 x 55 x 12 mm. Drill a vertical through-hole of diameter 14 mm at (-18, 9).",
    },
    {
        "id": "ho_05_three_holes",
        "category": "multiple_holes",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 120 x 45 x 7 mm. Drill three vertical through-holes of diameter 8 mm at X=-35, Y=0, X=0, Y=0, and X=35, Y=0.",
    },
    {
        "id": "ho_06_hole_pattern_3x2",
        "category": "hole_pattern",
        "expect_valid": True,
        "prompt": "Make a 110 x 70 x 10 mm plate with a 3x2 grid of vertical through-holes of diameter 6 mm and edge offsets of 12 mm in X and 12 mm in Y.",
    },
    {
        "id": "ho_07_standalone_slot",
        "category": "slot",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 85 x 55 x 11 mm. Cut a rectangular through-slot measuring 22 x 10 mm at X=10, Y=-5.",
    },
    {
        "id": "ho_08_fillet_vertical",
        "category": "fillet",
        "expect_valid": True,
        "prompt": "Create a centered box measuring 64 x 44 x 14 mm. Round its vertical edges with radius 4 mm.",
    },
    {
        "id": "ho_09_chamfer_slot_hole_alt",
        "category": "complex_multi_op",
        "expect_valid": True,
        "prompt": "Create a centered mounting plate of 96 x 64 x 12 mm. Chamfer the four upper perimeter edges by 2.5 mm. Make a rectangular opening 18 x 10 mm through the full thickness at X=-20, Y=5, and a circular through-hole of diameter 12 mm at X=22, Y=-6.",
    },
    {
        "id": "ho_10_container_alt",
        "category": "hollow_container",
        "expect_valid": True,
        "prompt": "Create a centered rectangular tray with outside dimensions 74 x 46 x 22 mm. Leave the top open, use side walls 4 mm thick and a base 5 mm thick. Add a circular drain, diameter 10 mm, through the bottom at X=-12, Y=6.",
    },
    {
        "id": "ho_11_boss_odd_height",
        "category": "cylindrical_boss",
        "expect_valid": True,
        "prompt": "Create a centered plate measuring 76 x 52 x 9 mm. Add a cylindrical boss of radius 9 mm and height 16 mm on top of the plate at X=-14, Y=6, with 2.5 mm overlap. Join both objects into one solid.",
    },
    {
        "id": "ho_12_stacked_blocks",
        "category": "boolean_construction",
        "expect_valid": True,
        "prompt": "Create a rectangular base measuring 50 x 36 x 8 mm with a smaller rectangular block measuring 22 x 16 x 12 mm centered on top. Merge them into one solid.",
    },
    {
        "id": "ho_neg_01_hole_outside",
        "category": "invalid_negative",
        "expect_valid": False,
        "prompt": "Create a centered plate measuring 60 x 40 x 10 mm. Drill a vertical through-hole of diameter 14 mm at X=28, Y=0.",
    },
    {
        "id": "ho_neg_02_wall_too_thick",
        "category": "invalid_negative",
        "expect_valid": False,
        "prompt": "Make an open-top container measuring 30 x 20 x 15 mm with 11 mm walls and a 4 mm floor.",
    },
    {
        "id": "ho_neg_03_pattern_1x1",
        "category": "invalid_negative",
        "expect_valid": False,
        "prompt": "Create a centered plate measuring 70 x 50 x 8 mm with a 1x1 rectangular hole pattern of diameter 8 mm, edge_offset_x 12 mm and edge_offset_y 10 mm.",
    },
    {
        "id": "ho_neg_04_chamfer_too_large",
        "category": "invalid_negative",
        "expect_valid": False,
        "prompt": "Make a 60 x 40 x 5 mm plate. First bevel its four top perimeter edges by 6 mm.",
    },
]


class _LegacyExtractorV34(RequirementExtractorV3):
    """Pre-improvement extractor matching the original 5 templates only."""

    def extract(self, prompt):
        from backend.cad_runtime.agent.cad_agent_v34 import normalize_wording, N
        import math
        import re

        normalized = normalize_wording(prompt)
        pattern = (
            rf"(?:Create|Make) a centered plate "
            rf"measuring {N} x {N} x {N} mm\. "
            rf"Add a cylindrical boss of radius "
            rf"{N} mm and height {N} mm on top "
            rf"of the plate at X={N}, Y={N}, "
            rf"with {N} mm overlap\. "
            rf"Join both objects into one solid\."
        )
        match = re.fullmatch(pattern, normalized, re.IGNORECASE)
        if not match:
            return super().extract(normalized)
        values = list(map(float, match.groups()))
        L, W, H, r, bh, x, y, overlap = values
        valid = (
            all(math.isfinite(v) for v in values)
            and min(L, W, H, r, bh) > 0
            and 0 < overlap < min(H, bh)
            and abs(x) + r < L / 2
            and abs(y) + r < W / 2
        )
        if not valid:
            return {"status": "unsupported", "requirements": [], "features": []}
        return {
            "status": "extracted",
            "design_type": "plate_with_boss",
            "units": "mm",
            "plate": {"length": L, "width": W, "height": H},
            "boss": {"radius": r, "height": bh, "x": x, "y": y, "overlap": overlap},
            "requirements": [],
            "features": [{"type": "cylindrical_boss"}],
            "ready_for_existing_checker": False,
        }


def _legacy_correction_message(instruction, feedback):
    if feedback is None:
        return instruction
    details = {
        "previous_plan": feedback.get("previous_plan"),
        "errors": feedback.get("errors"),
    }
    if feedback.get("verification"):
        details["verification"] = {
            k: feedback["verification"].get(k)
            for k in ("requirements", "features", "material_comparison", "errors")
        }
    return (
        instruction
        + "\nYour previous CAD plan failed validation. Engineering feedback:\n"
        + json.dumps(details, ensure_ascii=False)
        + "\nReturn one complete corrected JSON CAD plan."
    )


def _oracle_verify_plan(plan, oracle_extracted, oracle_verifier, registry):
    """Independently check whether a produced plan satisfies the ground-truth B-Rep oracle."""
    if not isinstance(plan, dict) or oracle_extracted.get("status") != "extracted":
        return False
    try:
        validate_plan(plan)
        shape = registry.build_shape(plan)
        ver = oracle_verifier.verify(shape, oracle_extracted)
        return bool(ver.get("success"))
    except Exception:
        return False


def evaluate_suite(cases, mode="improved"):
    """Run all benchmark cases in 'baseline' or 'improved' mode and return metrics + details."""
    oracle_extractor = RequirementExtractorV34()
    oracle_verifier = GeometryFeatureVerifierV34()
    registry = CADToolRegistry()
    exporter = STLExporter()

    client = preview.Stage3Client()
    if mode == "baseline":
        client.use_json_schema = False
        sys_prompt = BASELINE_SYSTEM_PROMPT.read_text("utf-8")
        plan_schema = None
        tool_schema = None
    else:
        client.use_json_schema = True
        sys_prompt = preview.SYSTEM_PROMPT.read_text("utf-8")
        plan_schema = build_plan_schema(allow_position=False)
        tool_schema = build_tool_plan_schema()

    rows = []
    total_llm_calls = 0
    valid_json_calls = 0
    valid_plan_calls = 0

    for case in cases:
        prompt = case["prompt"]
        oracle_ext = oracle_extractor.extract(prompt)
        expect_valid = case["expect_valid"]

        case_llm_calls = 0
        case_valid_json = 0
        case_valid_plan = 0

        def gen_plan(p, fb):
            nonlocal total_llm_calls, valid_json_calls, valid_plan_calls
            nonlocal case_llm_calls, case_valid_json, case_valid_plan
            total_llm_calls += 1
            case_llm_calls += 1
            msg = (
                _legacy_correction_message(p, fb)
                if mode == "baseline"
                else preview._correction_message(p, fb)
            )
            raw = client.complete(
                sys_prompt,
                msg,
                response_schema=plan_schema,
                schema_name="cad_plan",
                max_tokens=1024,
            )
            cleaned = preview._extract_json_text(raw)
            plan = CADAgentV34.parse_json(cleaned)
            valid_json_calls += 1
            case_valid_json += 1

            repaired, _ = repair_plan(plan)
            if isinstance(repaired, dict) and set(repaired) == {"error"}:
                valid_plan_calls += 1
                case_valid_plan += 1
                return repaired
            try:
                validate_plan(repaired)
                valid_plan_calls += 1
                case_valid_plan += 1
            except ValueError:
                pass
            preview._check_plan_cost(repaired)
            return repaired

        def gen_tools(message):
            raw = client.complete(
                TOOL_SYSTEM,
                message,
                response_schema=tool_schema,
                schema_name="cad_tool_plan",
                max_tokens=512,
            )
            return preview._extract_json_text(raw)

        t0 = time.time()
        if mode == "baseline":
            agent = CADAgentV34(
                plan_generator=gen_plan,
                tool_generator=gen_tools,
                enable_deterministic_repair=False,
            )
            # Restore legacy extractor & legacy repair_boss/repair_container behavior
            agent.extractor = _LegacyExtractorV34()
            agent.verifier = GeometryFeatureVerifierV34()

            orig_generate = agent.generate

            def baseline_generate(p, fb):
                if isinstance(fb, dict):
                    req = agent.extractor.extract(p)
                    if req.get("design_type") == "plate_with_boss":
                        r = agent.repair_boss(req, fb)
                        if r is not None:
                            return r
                    if req.get("design_type") == "container_with_drain":
                        r = agent.repair_container(req, fb)
                        if r is not None:
                            return r
                return orig_generate(p, fb)

            agent.generate = baseline_generate
        else:
            agent = CADAgentV34(
                plan_generator=gen_plan,
                tool_generator=gen_tools,
                enable_deterministic_repair=True,
            )

        report = agent.create(prompt)
        latency = round(time.time() - t0, 2)

        # Match cad_preview.py mesh acceptance semantics!
        accepted_plan = None
        if (
            report.get("success") is True
            and report.get("status") == "verified"
            and report.get("final_plan")
        ):
            accepted_plan = report["final_plan"]
        elif report.get("status") == "unverified" and report.get("candidate_plan"):
            attempts = report.get("attempts") or []
            last_exec = (attempts[-1].get("execution") if attempts else None) or {}
            if last_exec.get("success") is True:
                accepted_plan = report["candidate_plan"]

        exec_ok = accepted_plan is not None
        mesh_ok = False
        if accepted_plan is not None:
            try:
                mesh_resp = preview._create_mesh_response(exporter, accepted_plan)
                mesh_ok = bool(mesh_resp["mesh_validation"]["success"])
            except Exception:
                mesh_ok = False

        # Independent oracle evaluation
        attempts = report.get("attempts") or []
        attempt1_plan = attempts[0].get("plan") if attempts else None
        attempt1_satisfied = (
            _oracle_verify_plan(attempt1_plan, oracle_ext, oracle_verifier, registry)
            if expect_valid
            else False
        )
        final_satisfied = (
            _oracle_verify_plan(accepted_plan, oracle_ext, oracle_verifier, registry)
            if (expect_valid and accepted_plan is not None)
            else False
        )
        self_corrected = bool(
            expect_valid
            and not attempt1_satisfied
            and final_satisfied
            and report.get("attempt_count", 0) >= 2
        )

        # False acceptance:
        # 1) Negative/invalid prompt was accepted by the pipeline, OR
        # 2) Valid prompt was accepted with geometry that FAILS the independent B-Rep oracle!
        false_accepted = (
            (not expect_valid and accepted_plan is not None and mesh_ok)
            or (expect_valid and accepted_plan is not None and mesh_ok and not final_satisfied)
        )

        row = {
            "id": case["id"],
            "category": case["category"],
            "expect_valid": expect_valid,
            "status": report.get("status"),
            "attempt_count": report.get("attempt_count", 0),
            "llm_calls": case_llm_calls,
            "valid_json_calls": case_valid_json,
            "valid_plan_calls": case_valid_plan,
            "accepted": accepted_plan is not None and mesh_ok,
            "execution_ok": exec_ok,
            "mesh_ok": mesh_ok,
            "attempt1_satisfied": attempt1_satisfied,
            "final_satisfied": final_satisfied,
            "self_corrected": self_corrected,
            "false_accepted": false_accepted,
            "latency_s": latency,
        }
        rows.append(row)
        print(
            f"[{mode:8s}] {case['id']:32s} | status={str(row['status']):21s} "
            f"| att={row['attempt_count']} | att1_ok={str(attempt1_satisfied):5s} "
            f"| final_ok={str(final_satisfied):5s} | false_acc={str(false_accepted):5s} "
            f"| mesh={str(mesh_ok):5s} | {latency:5.2f}s",
            flush=True,
        )

    pos_rows = [r for r in rows if r["expect_valid"]]
    neg_rows = [r for r in rows if not r["expect_valid"]]
    failed_att1_pos = [r for r in pos_rows if not r["attempt1_satisfied"]]
    accepted_rows = [r for r in rows if r["execution_ok"]]
    latencies = [r["latency_s"] for r in rows]

    summary = {
        "mode": mode,
        "total_cases": len(rows),
        "positive_cases": len(pos_rows),
        "negative_cases": len(neg_rows),
        "valid_json_rate": round(valid_json_calls / total_llm_calls, 4) if total_llm_calls else 1.0,
        "valid_plan_rate": round(valid_plan_calls / total_llm_calls, 4) if total_llm_calls else 1.0,
        "execution_rate_pos": round(sum(r["execution_ok"] for r in pos_rows) / len(pos_rows), 4) if pos_rows else 0.0,
        "requirement_satisfaction_rate": round(sum(r["final_satisfied"] for r in pos_rows) / len(pos_rows), 4) if pos_rows else 0.0,
        "first_attempt_success_rate": round(sum(r["attempt1_satisfied"] for r in pos_rows) / len(pos_rows), 4) if pos_rows else 0.0,
        "self_correction_success_rate": (
            round(sum(r["self_corrected"] for r in failed_att1_pos) / len(failed_att1_pos), 4)
            if failed_att1_pos
            else None
        ),
        "self_corrected_count": sum(r["self_corrected"] for r in pos_rows),
        "failed_attempt1_count": len(failed_att1_pos),
        "false_acceptance_rate": round(sum(r["false_accepted"] for r in rows) / len(rows), 4) if rows else 0.0,
        "false_accepted_count": sum(r["false_accepted"] for r in rows),
        "negative_rejection_rate": (
            round(sum(not r["accepted"] for r in neg_rows) / len(neg_rows), 4)
            if neg_rows
            else None
        ),
        "mesh_validation_rate": (
            round(sum(r["mesh_ok"] for r in accepted_rows) / len(accepted_rows), 4)
            if accepted_rows
            else 0.0
        ),
        "latency_mean_s": round(statistics.mean(latencies), 2) if latencies else 0.0,
        "latency_median_s": round(statistics.median(latencies), 2) if latencies else 0.0,
        "latency_max_s": round(max(latencies), 2) if latencies else 0.0,
    }
    return {"summary": summary, "cases": rows}


def verify_oracle_coverage():
    """Dry-run check that every dev and held-out case has clean oracle status."""
    extractor = RequirementExtractorV34()
    for split_name, cases in [("dev", DEV_CASES), ("heldout", HELDOUT_CASES)]:
        for case in cases:
            ext = extractor.extract(case["prompt"])
            expected_status = "extracted" if case["expect_valid"] else "invalid_requirements"
            assert ext["status"] == expected_status, (
                f"{split_name}/{case['id']} expected oracle {expected_status}, got {ext}"
            )
    print(f"Oracle coverage verified: {len(DEV_CASES)} dev + {len(HELDOUT_CASES)} held-out cases OK.")


def main():
    parser = argparse.ArgumentParser(description="Forma3D CAD Agent Benchmark")
    parser.add_argument("--split", choices=["dev", "heldout", "all"], default="all")
    parser.add_argument("--mode", choices=["baseline", "improved", "both"], default="both")
    parser.add_argument("--dry-run", action="store_true", help="Verify oracle extraction without calling LLM")
    parser.add_argument("--output", type=str, default=None, help="Optional JSON report path")
    args = parser.parse_args()

    if args.dry_run:
        verify_oracle_coverage()
        return

    os.environ.setdefault("FORMA3D_MODEL_URL", "http://127.0.0.1:8091/v1/chat/completions")
    os.environ.setdefault("FORMA3D_MODEL_ID", "forma3d-stage3")

    splits = []
    if args.split in ("dev", "all"):
        splits.append(("dev", DEV_CASES))
    if args.split in ("heldout", "all"):
        splits.append(("heldout", HELDOUT_CASES))

    modes = ["baseline", "improved"] if args.mode == "both" else [args.mode]
    results = {}

    for mode in modes:
        results[mode] = {}
        for split_name, cases in splits:
            print(f"\n================ {mode.upper()} :: {split_name.upper()} ================", flush=True)
            res = evaluate_suite(cases, mode=mode)
            results[mode][split_name] = res
            print(f"\nSUMMARY ({mode}/{split_name}):", json.dumps(res["summary"], indent=2), flush=True)

    if args.output:
        Path(args.output).write_text(json.dumps(results, indent=2), encoding="utf-8")
        print(f"\nSaved benchmark report to {args.output}", flush=True)


if __name__ == "__main__":
    main()
