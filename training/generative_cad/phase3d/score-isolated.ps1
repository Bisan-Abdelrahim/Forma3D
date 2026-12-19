param(
    [Parameter(Mandatory=$true)][string]$Predictions,
    [Parameter(Mandatory=$true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$training = Join-Path $repo 'training\generative_cad'
$runtime = Join-Path $repo 'backend\generative_cad'
$inputFile = (Resolve-Path -LiteralPath $Predictions).Path
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$out = (Resolve-Path -LiteralPath $OutputDirectory).Path
if (Test-Path -LiteralPath (Join-Path $out 'development.scored.jsonl')) { throw 'Use a fresh scoring directory.' }
$arguments = @(
    'run','--rm','--network','none','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
    '--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534',
    '--memory','2g','--memory-swap','2g','--cpus','2','--pids-limit','64',
    '--env','OPENBLAS_NUM_THREADS=1','--env','OMP_NUM_THREADS=1',
    '--mount',"type=bind,source=$training,target=/app/training/generative_cad,readonly",
    '--mount',"type=bind,source=$runtime,target=/app/backend/generative_cad,readonly",
    '--mount',"type=bind,source=$inputFile,target=/predictions.jsonl,readonly",
    '--mount',"type=bind,source=$out,target=/output",
    'forma3d-phase3b-scorer:1','python','-m','training.generative_cad.phase3d.score',
    '/predictions.jsonl','/output/development.scored.jsonl'
)
& docker.exe @arguments
if ($LASTEXITCODE -ne 0) { throw "Isolated scoring failed (exit $LASTEXITCODE)." }
