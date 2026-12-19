# Independent private evaluation guide

This work belongs to a teammate who did not author the training data and will not select the V2 checkpoint. Keep the private folder outside the Forma3D checkout on a separate account or machine. The owner shares one SHA-256 commitment before training. Keep the actual examples, answers, and scoring logs private.

## 1. Plan and author 30–50 cases

Use English and at least 20 independent design families. A suggested set is 36 cases with 20 new-design requests, eight edits, and eight repairs. Include rotated parts, mating gaps, independent assemblies, and parameter overrides throughout. Start with requirements a user might give. Generation prompts should identify parts by role or observable behavior and leave identifier choice to the model. Edits and repairs include a complete starting manifest with stable IDs. Document discretionary assumptions separately in your private authoring notes. Check families and functional similarities against the public development inventory before building references.

Write one UTF-8 JSON object per line in a file named `cases.jsonl`:

| Field | Required content |
| --- | --- |
| `sample_id`, `family` | Unique case ID and a previously unseen engineering family label |
| `language`, `task`, `instruction` | `en`, one of `generate`, `modify`, `repair`, and the natural-language user request |
| `target` | A private reference object containing `name`, `source`, `parameters`, and `components` |
| `assertions` | Expected component IDs, dimensions, and at least one functional geometry check |
| `alternative` | Object with an exposed parameter `id`, a distinct allowed `value`, and its own `assertions` |
| `manual_review` | Nonempty list of things such as material suitability, tolerances, and physical fit |
| `previous` | For edits and repairs, the original manifest. For repairs, this must actually exhibit the failure |
| `preservation_note` | For edits, what must remain unchanged. Add `unchanged` checks for retained parts where suitable |
| `expected_repair_failure` | For repairs, the observed CAD error code or `engineering_assertion_failed` |
| `structural_review` | Independent explanation when a public operation skeleton matches despite a different function |

Use the same JSON assertion formats as the public V2 corpus. `dimensions` uses `id` and local XYZ `mm`; `components` uses `ids`. A `section` uses the world `axis`, other coordinates in XYZ order as `transverse_mm`, and sorted intersection positions as `mm`. An empty intersection list is one way to verify an unobstructed passage. Use enough fixtures and witness points to catch moved bores, swapped axes, incorrect clearances, or missing parts. For an assembly, declare an explicit identity binding rule for role-based generation before any predictions. Record any ambiguous assignments as failures.

## 2. Render and freeze in isolation

Use the pinned Phase 3B scorer image on the independent machine. Run from the published repo checkout, substituting your private folder path:

```powershell
Set-Location C:\Users\hp\Forma3D
docker.exe build -t forma3d-phase3b-scorer:1 -f training/generative_cad/phase3b/Dockerfile training/generative_cad/phase3b
powershell.exe -NoProfile -ExecutionPolicy Bypass -File training/generative_cad/phase3f/blind-isolated.ps1 -PrivateDirectory D:\Private\Forma3DBlind
(Get-FileHash -LiteralPath D:\Private\Forma3DBlind\freeze-manifest.json).Hash.ToLowerInvariant()
```

The wrapper runs as an unprivileged, network-disabled Docker worker. It checks release hashes, overlap, source, meshes, engineering witnesses, genuine parametric changes, and the original repair fault. Errors include a case ID. Fix issues in the private folder and rerun before issuing a commitment. Once frozen, archive the original bytes and record the UTC date, reviewer name, scoring protocol and role mapping alongside the manifest. Keep the private reference file and output local. If a case is corrected after the commitment, create a new independently versioned holdout before training. For structural flags, manually compare the entire functional design, not just its label.

## 3. Keep selection independent

The training owner receives only the freeze-manifest digest. The training notebook also needs a separate approval record binding the exact reviewed dataset and experiment hashes. The evaluator keeps the private cases outside all training bundles and checkpoints. The owner uses public development scores to choose a final checkpoint. Freeze the adapter digests, inference context, decode settings, and scoring implementation before running the private comparison. Run raw predictions through the isolated scorer using your frozen role-binding rule and report counts, paired pass/fail transitions, time and memory. The reference-validation CLI prepares and freezes the private data. An independent prediction-scoring run and role adjudication are required after training. No private reference cases have been authored in this task.

Predefined acceptance criteria for the private comparison:

- V2 improves generation by at least 15 percentage points and has at least three net paired generation wins.
- Overall engineering pass count improves. Modification, repair, applicable assembly relationships, and parameter replay each regress by no more than one case.
- At least 90% of responses satisfy each of strict JSON, manifest validity, and mesh validity. Report all three explicitly.
- Compare peak allocated and reserved VRAM and median generation time on the same GPU, with the same quantization, context, and completion cap. The resource goal is the existing 4 GiB inference class with median latency no more than 20% above V1.
- Document applicability and denominators before the run. Private performance cannot establish strength, safety, or manufacturing readiness.
