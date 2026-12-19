param(
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [string]$Python = '.\backend\.venv\Scripts\python.exe',
    [string]$Adapter = 'models/forma3d_generative_cad_v1_lora'
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Push-Location $root
try {
    & $Python -c "from training.generative_cad.phase3e.audit import preflight; preflight()"
    if ($LASTEXITCODE -ne 0) { throw 'Frozen comparison preflight failed.' }
    $prior = Get-Content training/generative_cad/phase3b/results/base.run.json -Raw | ConvertFrom-Json
    $flags = @('--revision', $prior.requested_revision, '--tokenizer', $prior.tokenizer,
        '--context-limit', $prior.context_limit, '--max-new-tokens', $prior.max_new_tokens, '--local-files-only')
    $cases = @(
        @('bilingual', 'training/generative_cad/data/test.jsonl', 'v1', $Adapter),
        @('english', 'training/generative_cad/phase3b/data/english-eval.jsonl', 'base', ''),
        @('english', 'training/generative_cad/phase3b/data/english-eval.jsonl', 'stage3', 'models/forma3d_stage3_lora'),
        @('english', 'training/generative_cad/phase3b/data/english-eval.jsonl', 'v1', $Adapter)
    )
    foreach ($case in $cases) {
        $output = Join-Path $OutputDirectory "$($case[0])/$($case[2]).jsonl"
        $metadata = [IO.Path]::ChangeExtension($output, 'run.json')
        if ((Test-Path -LiteralPath $output) -or (Test-Path -LiteralPath $metadata)) {
            throw "Run already exists: $output. Preserve it and use a fresh output directory."
        }
        $options = @()
        if ($case[3]) { $options = @('--adapter', $case[3]) }
        & $Python -m training.generative_cad.evaluate generate $case[1] $output @flags @options
        if ($LASTEXITCODE -ne 0) { throw "Generation failed for $output; keep the raw output." }
    }
} finally {
    Pop-Location
}
