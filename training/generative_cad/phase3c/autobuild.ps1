param([Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$training = Join-Path $repo 'training\generative_cad'
$runtime = Join-Path $repo 'backend\generative_cad'
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$output = (Resolve-Path -LiteralPath $OutputDirectory).Path
if ($training.StartsWith($output + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $output -eq $training -or $output -eq $runtime -or
    $runtime.StartsWith($output + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $output.StartsWith($runtime + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a dedicated output directory.'
}
$arguments = @(
    'run', '--rm', '--network', 'none', '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
    '--memory', '2g', '--memory-swap', '2g', '--cpus', '2', '--pids-limit', '64',
    '--env', 'OPENBLAS_NUM_THREADS=1', '--env', 'OMP_NUM_THREADS=1',
    '--mount', "type=bind,source=$training,target=/app/training/generative_cad,readonly",
    '--mount', "type=bind,source=$runtime,target=/app/backend/generative_cad,readonly",
    '--mount', "type=bind,source=$output,target=/output",
    'forma3d-phase3b-scorer:1', 'python', '-m', 'training.generative_cad.phase3c.build', '/output'
)
& docker.exe @arguments
if ($LASTEXITCODE -ne 0) { throw "Phase 3C validation failed (exit $LASTEXITCODE)." }
