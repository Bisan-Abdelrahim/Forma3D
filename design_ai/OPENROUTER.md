# OpenRouter backend experiment

Run in PowerShell at the repository root with Docker Desktop running and the pinned local CadQuery image available. Set OPENROUTER_API_KEY in the backend process environment or the ignored backend/.env. Do not put credentials in prompts, source or command arguments.

```powershell
$py = '.\backend\.venv\Scripts\python.exe'
& $py -B -m design_ai.openrouter catalog
& $py -B -m unittest -v design_ai.test_openrouter design_ai.test_design
& $py -B -m design_ai.openrouter demo
$run = Get-ChildItem .\design_ai\openrouter_runs -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'index.html') } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Invoke-Item (Join-Path $run.FullName 'index.html')
```

For a single description, use `& $py -B -m design_ai.openrouter generate "A compact bookend"`. Custom prompts receive solid and export checks only. The demo uses fixed public prompts and additional geometric checks. Each case is limited to one initial response and two repairs. Each generation or repair tries up to six explicitly allowed free models in order. Provider failures permit fallback. Account or unclear rate limits and routing mismatches stop the run. The usage ledger identifies case, attempt and actual model. Endpoints under Retry-After remain excluded during the cooldown. Preflight catalog entries without post_attempted=true are not inference requests. A sent request with no returned cost is unconfirmed.

To regenerate the first available saved design offline with a 5% increase to the first dimension, use the same PowerShell session after a successful run.

```powershell
$file = Get-ChildItem $run.FullName -Filter design.json -Recurse | Where-Object { $_.Directory.Name -like 'case*-attempt*' } | Sort-Object FullName | Select-Object -First 1
if (!$file) { throw 'No design available' }
$p = (Get-Content -Raw $file.FullName | ConvertFrom-Json).parameters[0]
$value = ([double]$p.value * 1.05).ToString([cultureinfo]::InvariantCulture)
& $py -B -m design_ai.openrouter edit $file.FullName "$($p.name)=$value"
```

Keep generated source as text. The CLI uses stdin with no host mounts. It runs the source inside Docker, checks reconstructed BREP in a second container and renders STL in a third. Each container has a 60 second deadline. The edit command creates a new output directory. Inspect validation.json for each export and assessment.json for the automatic edit comparison.

## Functional review

The geometric checks are screening tests. Verify real fit before counting a product as accepted. The phone probe approximates a vertical handset and can reject angled stands. Test tipping and retention. The lid path samples translations and may miss collisions between samples. Check all compartment openings and full guided travel. A concave cylindrical face can be unrelated to cable routing. Verify cable entry and headband support. Rasterized pockets can miss openings at different heights. Verify pen access and tray usability. Inspect the planter outlet and water path with the pot seated. A drain can be blocked by contact with the tray. No load, friction or fluid simulation is performed.
