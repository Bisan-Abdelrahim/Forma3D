param(
    [Parameter(Mandatory=$true)][string]$PrivateDirectory,
    [string]$Development = 'training/generative_cad/phase3f/full-data'
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$private = (Resolve-Path -LiteralPath $PrivateDirectory).Path
$developmentPath = (Resolve-Path -LiteralPath $Development).Path
if ($private -eq $repo -or $private.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $repo.StartsWith($private + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use a separate private directory, outside the repository and its ancestors.'
}
$cases = Join-Path $private 'cases.jsonl'
if (!(Test-Path -LiteralPath $cases -PathType Leaf)) { throw 'The private folder must contain cases.jsonl.' }
$runtime = Join-Path $repo 'backend\generative_cad'
$training = Join-Path $repo 'training\generative_cad'
$arguments = @(
    'run','--rm','--network','none','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
    '--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534',
    '--memory','2g','--memory-swap','2g','--cpus','2','--pids-limit','64',
    '--env','OPENBLAS_NUM_THREADS=1','--env','OMP_NUM_THREADS=1',
    '--mount',"type=bind,source=$training,target=/app/training/generative_cad,readonly",
    '--mount',"type=bind,source=$runtime,target=/app/backend/generative_cad,readonly",
    '--mount',"type=bind,source=$developmentPath,target=/development,readonly",
    '--mount',"type=bind,source=$private,target=/private",
    'forma3d-phase3b-scorer:1','python','-m','training.generative_cad.phase3f.blind',
    '/private/cases.jsonl','/development','/private/freeze-manifest.json'
)
& docker.exe @arguments
if ($LASTEXITCODE -ne 0) { throw "Private validation failed (exit $LASTEXITCODE)." }
Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $private 'freeze-manifest.json')
