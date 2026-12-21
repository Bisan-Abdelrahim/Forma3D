param(
    [Parameter(Mandatory = $true)]
    [string] $PredictionsDirectory,
    [Parameter(Mandatory = $true)]
    [string] $OutputDirectory,
    [string[]] $Conditions = @('base', 'stage3'),
    [ValidateSet('bilingual', 'english', 'development')]
    [string] $Benchmark = 'bilingual'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$training = Join-Path $repo 'training\generative_cad'
$runtime = Join-Path $repo 'backend\generative_cad'
$inputPath = (Resolve-Path -LiteralPath $PredictionsDirectory).Path
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$outputPath = (Resolve-Path -LiteralPath $OutputDirectory).Path
if ($inputPath -eq $outputPath) { throw 'Use a separate scoring output directory.' }
$dataset = 'training/generative_cad/data/test.jsonl'
$scorer = 'training.generative_cad.phase3b.score'
if ($Benchmark -eq 'english') {
    $dataset = 'training/generative_cad/phase3b/data/english-eval.jsonl'
    $scorer = 'training.generative_cad.evaluate'
} elseif ($Benchmark -eq 'development') {
    $dataset = 'training/generative_cad/data/validation.jsonl'
    $scorer = 'training.generative_cad.evaluate'
}

foreach ($condition in $Conditions) {
    if ($condition -notmatch '^[a-z][a-z0-9-]*$') { throw 'Invalid condition name.' }
    $arguments = @(
        'run', '--rm', '--network', 'none', '--read-only',
        '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
        '--memory', '2g', '--memory-swap', '2g', '--cpus', '2', '--pids-limit', '64',
        '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1',
        '--mount', "type=bind,source=$training,target=/app/training/generative_cad,readonly",
        '--mount', "type=bind,source=$runtime,target=/app/backend/generative_cad,readonly",
        '--mount', "type=bind,source=$inputPath,target=/predictions,readonly",
        '--mount', "type=bind,source=$outputPath,target=/scores",
        'forma3d-phase3b-scorer:1', 'python', '-m', $scorer
    )
    if ($Benchmark -ne 'bilingual') { $arguments += 'score' }
    $arguments += @($dataset, "/predictions/$condition.jsonl", "/scores/$condition.scored.jsonl", '--isolated')
    & docker.exe @arguments
    if ($LASTEXITCODE -ne 0) { throw "Scoring failed for $condition (exit $LASTEXITCODE)." }
}
