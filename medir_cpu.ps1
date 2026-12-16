# Mede o CPU por processo durante uma live curta e ajuda a comparar com o OBS.
#
# Uso (com a live ja a decorrer):
#   powershell -ExecutionPolicy Bypass -File .\medir_cpu.ps1 -Segundos 60
#
# Le o tempo de CPU de cada processo a cada segundo. No fim mostra a media, o
# pico e o total. "Media CPU%" e a parte do CPU total do PC (como no Gestor
# de Tarefas). Para comparar com o OBS, corre o mesmo script durante uma live
# do OBS com as mesmas definicoes (resolucao, fps, kbps e encoder).

param(
    [int]$Segundos = 60,
    [double]$Intervalo = 1.0
)

$ErrorActionPreference = 'SilentlyContinue'

if ($Segundos -lt 5) { $Segundos = 5 }
if ($Intervalo -lt 0.5) { $Intervalo = 0.5 }
if ($Intervalo -gt 5) { $Intervalo = 5 }

$logical = [Environment]::ProcessorCount
if ($logical -lt 1) { $logical = 1 }

$roles = @(
    'App: renderer (painel)',
    'App: GPU',
    'App: utility',
    'App: main (servidor)',
    'App: FFmpeg',
    'OBS: principal',
    'OBS: auxiliar'
)

$cpuRole = @{}
$picoRole = @{}
$procRole = @{}
foreach ($r in $roles) {
    $cpuRole[$r] = 0.0
    $picoRole[$r] = 0.0
    $procRole[$r] = @{}
}

function Get-Role {
    param([string]$Name, [string]$Cmd, [string]$ParentName)
    $n = $Name.ToLowerInvariant()
    if ($n -eq 'fb live streamer.exe') {
        if ($Cmd -match '--type=renderer') { return 'App: renderer (painel)' }
        if ($Cmd -match '--type=gpu-process') { return 'App: GPU' }
        if ($Cmd -match '--type=utility') { return 'App: utility' }
        if ($Cmd -match '--type=') { return '' }
        return 'App: main (servidor)'
    }
    if ($n -eq 'ffmpeg.exe') {
        # O FFmpeg da app e filho do processo principal do Electron.
        if ($ParentName -and $ParentName.ToLowerInvariant() -like 'fb live streamer*') { return 'App: FFmpeg' }
        return ''
    }
    if ($n -like 'obs*') {
        if ($n -eq 'obs64.exe' -or $n -eq 'obs32.exe') { return 'OBS: principal' }
        return 'OBS: auxiliar'
    }
    return ''
}

function Get-CpuTotalSeg {
    # Soma do tempo de CPU de todos os processos, sem o Idle.
    $sum = 0.0
    foreach ($p in (Get-Process)) {
        if ($p.ProcessName -eq 'Idle') { continue }
        try { $sum += $p.TotalProcessorTime.TotalSeconds } catch {}
    }
    return $sum
}

function Take-Sample {
    param([double]$Agora, [hashtable]$Prev, [hashtable]$CpuRole, [hashtable]$PicoRole, [hashtable]$ProcRole, [int]$Logical)
    $filtro = "Name='FB Live Streamer.exe' OR Name='ffmpeg.exe' OR Name LIKE 'obs%'"
    $lista = Get-CimInstance Win32_Process -Filter $filtro | Select-Object ProcessId, Name, CommandLine, ParentProcessId
    $byId = @{}
    foreach ($c in $lista) { $byId[[int]$c.ProcessId] = $c }
    foreach ($p in (Get-Process)) {
        $pn = $p.ProcessName
        if ($pn -ne 'FB Live Streamer' -and $pn -ne 'ffmpeg' -and $pn -notlike 'obs*') { continue }
        $c = $byId[[int]$p.Id]
        if ($null -eq $c) { continue }
        $par = $byId[[int]$c.ParentProcessId]
        $parentName = ''
        if ($null -ne $par) { $parentName = [string]$par.Name }
        $role = Get-Role -Name ([string]$c.Name) -Cmd ([string]$c.CommandLine) -ParentName $parentName
        if ($role -eq '') { continue }
        $cpu = 0.0
        try { $cpu = $p.TotalProcessorTime.TotalSeconds } catch { continue }
        $key = "$role|$($p.Id)"
        if ($Prev.ContainsKey($key)) {
            $a = $Prev[$key]
            $d = $cpu - $a.Cpu
            $dt = $Agora - $a.Time
            if ($d -lt 0) { $d = 0 }
            if ($dt -gt 0) {
                $CpuRole[$role] = $CpuRole[$role] + $d
                $pct = ($d / $dt) / $Logical * 100.0
                if ($pct -gt $PicoRole[$role]) { $PicoRole[$role] = $pct }
            }
            $a.Cpu = $cpu
            $a.Time = $Agora
        } else {
            $Prev[$key] = @{ Cpu = $cpu; Time = $Agora }
        }
        if (-not $ProcRole[$role].ContainsKey([int]$p.Id)) {
            $ProcRole[$role][[int]$p.Id] = [string]$p.ProcessName
        }
    }
}

Write-Host ("A medir durante {0} s ({1} processadores logicos). Mantenha a live a correr." -f $Segundos, $logical)
Write-Host ""

$prev = @{}
$totalInicio = Get-CpuTotalSeg
$sw = [System.Diagnostics.Stopwatch]::StartNew()

Take-Sample -Agora $sw.Elapsed.TotalSeconds -Prev $prev -CpuRole $cpuRole -PicoRole $picoRole -ProcRole $procRole -Logical $logical
$amostras = 1
$proximo = 0.0

while ($true) {
    $proximo += $Intervalo
    if ($proximo -gt $Segundos) { $proximo = [double]$Segundos }
    $espera = $proximo - $sw.Elapsed.TotalSeconds
    if ($espera -gt 0.001) {
        $ms = [int]($espera * 1000)
        if ($ms -lt 1) { $ms = 1 }
        Start-Sleep -Milliseconds $ms
    }
    Take-Sample -Agora $sw.Elapsed.TotalSeconds -Prev $prev -CpuRole $cpuRole -PicoRole $picoRole -ProcRole $procRole -Logical $logical
    $amostras++
    if ($proximo -ge $Segundos - 0.001) { break }
}

$sw.Stop()
$decorrido = $sw.Elapsed.TotalSeconds
if ($decorrido -lt 0.1) { $decorrido = 0.1 }
$totalFim = Get-CpuTotalSeg
$totalPc = (($totalFim - $totalInicio) / $decorrido) / $logical * 100.0
if ($totalPc -lt 0) { $totalPc = 0 }
if ($totalPc -gt 100) { $totalPc = 100 }

Write-Host ("Medicao: {0:N0} s, {1} amostras. CPU % = parte do CPU total do PC (como no Gestor de Tarefas)." -f $decorrido, $amostras)
Write-Host ("CPU total do PC (aprox.): {0:N1}%" -f $totalPc)
Write-Host ""
Write-Host ("{0,-30} {1,10} {2,9} {3,9}  {4}" -f 'Processo', 'Media CPU%', 'Pico %', 'Nucleos', 'PIDs')
Write-Host ("{0,-30} {1,10} {2,9} {3,9}  {4}" -f ('-' * 30), ('-' * 10), ('-' * 9), ('-' * 9), ('-' * 20))

$totalApp = 0.0
$totalObs = 0.0
$temAlgo = $false
foreach ($r in $roles) {
    if ($procRole[$r].Count -eq 0) { continue }
    $temAlgo = $true
    $media = $cpuRole[$r] / $decorrido / $logical * 100.0
    $nucleos = $cpuRole[$r] / $decorrido
    $ids = @()
    foreach ($id in ($procRole[$r].Keys | Sort-Object)) {
        $ids += ("{0}:{1}" -f $procRole[$r][$id], $id)
    }
    Write-Host ("{0,-30} {1,9:N1}% {2,8:N1}% {3,9:N2}  {4}" -f $r, $media, $picoRole[$r], $nucleos, ($ids -join ' '))
    if ($r -like 'App:*') { $totalApp += $media }
    if ($r -like 'OBS:*') { $totalObs += $media }
}

if (-not $temAlgo) {
    Write-Host "Nao encontrei processos da app nem do OBS. Abra a app (ou o OBS) com a live a correr e tente outra vez."
    return
}

Write-Host ("{0,-30} {1,10} {2,9} {3,9}" -f ('-' * 30), ('-' * 10), ('-' * 9), ('-' * 9))
if ($totalApp -gt 0) {
    Write-Host ("{0,-30} {1,9:N1}% {2,8} {3,9:N2}" -f 'TOTAL app (Electron + FFmpeg)', $totalApp, '', ($totalApp / 100.0 * $logical))
}
if ($totalObs -gt 0) {
    Write-Host ("{0,-30} {1,9:N1}% {2,8} {3,9:N2}" -f 'TOTAL OBS', $totalObs, '', ($totalObs / 100.0 * $logical))
}

Write-Host ""
Write-Host "Para comparar com o OBS: use a mesma resolucao, fps, kbps e encoder (NVENC H.264 ou AMF),"
Write-Host "e corra este script durante uma live do OBS com a mesma duracao."
Write-Host "O peso da app e o TOTAL app. Veja no renderer, no GPU e no FFmpeg onde esta a maior parte."
