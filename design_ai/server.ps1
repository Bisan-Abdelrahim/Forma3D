param([ValidateSet('start','stop','status')][string]$Action='status',[int]$Layers=20,[int]$Context=5120,[int]$Threads=6,[int]$Port=8193)
$ErrorActionPreference='Stop'
$dir=Join-Path (Split-Path $PSScriptRoot) 'models\q35-b13520'
$binary=(Get-ChildItem -LiteralPath $dir -Filter llama-server.exe -Recurse|Select-Object -First 1).FullName
$state=Join-Path $PSScriptRoot "server-$Port.json"
if(Test-Path $state){
    $info=Get-Content -Raw $state | ConvertFrom-Json
    $active=Get-Process -Id $info.pid -ErrorAction SilentlyContinue
    if($active -and $active.Path -eq $binary -and $active.StartTime.Ticks -eq $info.ticks){
        if($Action -eq 'stop'){Stop-Process -InputObject $active;Write-Output 'Local inference stopped';return}
        if($Action -eq 'start'){throw 'Server already running'}
        $info;Invoke-RestMethod "http://127.0.0.1:$Port/health";return
    }
}
if($Action -ne 'start'){Write-Output 'Stopped';return}
if($Layers -lt 1 -or $Layers -gt 28 -or $Context -lt 4096 -or $Context -gt 12288){throw 'Check resource limits'}
$log=Join-Path $PSScriptRoot ("server-"+(Get-Date -Format 'yyyyMMdd-HHmmss'))
$model=Join-Path $dir 'Qwen3.5-9B-Q4_K_M.gguf'
if(!(Test-Path $model)){throw 'Run installer first'}
$arguments="-m `"$model`" --host 127.0.0.1 --port $Port -np 1 -ngl $Layers -c $Context -t $Threads -b 128 -ub 64 --jinja --reasoning off --cors-origins localhost --fit off --cache-ram 0 --no-webui --no-context-shift"
$p=Start-Process -FilePath $binary -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardError "$log.err" -RedirectStandardOutput "$log.out"
@{pid=$p.Id;ticks=$p.StartTime.Ticks;layers=$Layers;context=$Context;threads=$Threads;port=$Port;log=$log}|ConvertTo-Json|Set-Content $state
for($i=0;$i -lt 180;$i++){
    if($p.HasExited){Get-Content "$log.err" -Tail 15;throw 'server exited'}
    try {Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2;return} catch {Start-Sleep 1}
}
throw 'Health timeout, check server logs'


