param([Parameter(Mandatory=$true)][string]$OutputDirectory, [ValidateRange(0,4)][int]$Batch = 0, [string]$Resume)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$training = Join-Path $repo 'training\generative_cad'
$runtime = Join-Path $repo 'backend\generative_cad'
$output = New-Item -ItemType Directory -Path $OutputDirectory
$outputPath = $output.FullName
if ($outputPath -eq $training -or $outputPath -eq $runtime -or
    $outputPath.StartsWith($runtime + '\', [StringComparison]::OrdinalIgnoreCase) -or
    ($outputPath.StartsWith($training + '\', [StringComparison]::OrdinalIgnoreCase) -and
    -not $outputPath.StartsWith((Join-Path $training 'phase3f') + '\', [StringComparison]::OrdinalIgnoreCase))) {
    throw 'Use a new directory outside existing protected datasets and runtime.'
}
$arguments = @(
    'run','--rm','--network','none','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
    '--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534',
    '--memory','2g','--memory-swap','2g','--cpus','2','--pids-limit','64',
    '--env','OPENBLAS_NUM_THREADS=1','--env','OMP_NUM_THREADS=1',
    '--mount',"type=bind,source=$training,target=/app/training/generative_cad,readonly",
    '--mount',"type=bind,source=$runtime,target=/app/backend/generative_cad,readonly",
    '--mount',"type=bind,source=$outputPath,target=/output"
)
if ($Resume) {
    if (!$Batch) { throw 'Resume requires an expansion batch number.' }
    $resumePath = (Resolve-Path -LiteralPath $Resume).Path
    $arguments += @('--mount',"type=bind,source=$resumePath,target=/resume,readonly")
}
$arguments += 'forma3d-phase3b-scorer:1'
if ($Batch) {
    $arguments += @('python','-m','training.generative_cad.phase3f.full','batch','/output',"$Batch")
    if ($Resume) { $arguments += @('--resume','/resume') }
}
else { $arguments += @('python','-m','training.generative_cad.phase3f.build','/output') }
& docker.exe @arguments
if ($LASTEXITCODE -ne 0) { throw "Phase 3F-A build failed (exit $LASTEXITCODE)." }
