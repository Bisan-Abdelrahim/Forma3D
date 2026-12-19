"""Strict JSON reports with explicit non-finite diagnostics."""

import math


def sanitize_metrics(value):
    warnings = []
    failures = []

    def visit(item, path, key=""):
        if isinstance(item, float) and not math.isfinite(item):
            warning = {"path": path, "original": str(item), "serialized_value": None}
            warnings.append(warning)
            if "loss" in key.lower():
                failures.append(warning)
            return None
        if isinstance(item, dict):
            return {name: visit(child, f"{path}.{name}", name) for name, child in item.items()}
        if isinstance(item, (list, tuple)):
            return [visit(child, f"{path}[{i}]", key) for i, child in enumerate(item)]
        return item

    return visit(value, "root"), warnings, failures


def invalid_adapter_weights(model):
    import torch

    return [name for name, value in model.named_parameters()
            if (".lora_A." in name or ".lora_B." in name) and not torch.isfinite(value).all().item()]
