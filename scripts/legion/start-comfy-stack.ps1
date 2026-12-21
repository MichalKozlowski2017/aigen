<#
.SYNOPSIS
  Jeden skrypt: ComfyUI + aigen queue worker (+ watcher indeksu galerii).

.DESCRIPTION
  Skopiuj ten folder do katalogu ComfyUI (obok main.py) albo uruchom z AIGen:
    powershell -File scripts/legion/start-comfy-stack.ps1 -ComfyRoot "C:\Users\...\ComfyUI"

  Dostęp z Vercel: Tailscale Funnel (stały adres https://<maszyna>.<tailnet>.ts.net/<sekretna-ścieżka>),
  skonfigurowany raz poleceniem `tailscale funnel` — ten skrypt nic nie publikuje.
  Panel ma COMFYUI_URL ustawione na stałe w env Vercel.

.NOTES
  Wymaga: venv Comfy (opcjonalnie), Python.
#>
[CmdletBinding()]
param(
  [string]$ComfyRoot = "",
  [string]$Listen = "127.0.0.1",
  [int]$Port = 8188,
  [switch]$SkipWorker,
  [string[]]$ComfyExtraArgs = @()
)

$ErrorActionPreference = "Stop"

function Resolve-ComfyRoot {
  param([string]$Hint)
  if ($Hint -and (Test-Path (Join-Path $Hint "main.py"))) { return (Resolve-Path $Hint).Path }
  $here = $PSScriptRoot
  # scripts/legion → repo aigen; albo skrypt leży bezpośrednio w ComfyUI\scripts\legion
  foreach ($cand in @(
      (Join-Path $here "..\.."),
      (Join-Path $here "..\..\.."),
      (Join-Path $here ".."),
      $here,
      "C:\Users\mkozl\Sites\ComfyUI"
    )) {
    $p = [System.IO.Path]::GetFullPath($cand)
    if (Test-Path (Join-Path $p "main.py")) { return $p }
  }
  throw "Nie znaleziono ComfyUI (main.py). Podaj -ComfyRoot."
}

$root = Resolve-ComfyRoot -Hint $ComfyRoot
$logs = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logs | Out-Null

$stackLog = Join-Path $logs "aigen-stack.log"

function Write-StackLog([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format "o"), $msg
  Add-Content -Path $stackLog -Value $line
  Write-Host $line
}

function Test-ComfyUp {
  try {
    $r = Invoke-WebRequest -Uri "http://${Listen}:${Port}/system_stats" -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

function Start-ComfyIfNeeded {
  if (Test-ComfyUp) {
    Write-StackLog "ComfyUI juz dziala na ${Listen}:${Port}"
    return
  }
  $venvPy = Join-Path $root "venv\Scripts\python.exe"
  $py = if (Test-Path $venvPy) { $venvPy } else { "python" }
  $args = @("main.py", "--listen", $Listen, "--port", "$Port") + $ComfyExtraArgs
  Write-StackLog "Start ComfyUI: $py $($args -join ' ')"
  Start-Process -FilePath $py -ArgumentList $args -WorkingDirectory $root -WindowStyle Minimized
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    if (Test-ComfyUp) {
      Write-StackLog "ComfyUI OK (/system_stats 200)"
      return
    }
    Start-Sleep -Seconds 2
  }
  throw "ComfyUI nie odpowiedzial na /system_stats w 90s"
}

function Start-WorkerIfNeeded {
  if ($SkipWorker) {
    Write-StackLog "Pomijam queue worker (-SkipWorker)"
    return
  }
  $workerScript = Join-Path $PSScriptRoot "start-queue-worker.ps1"
  if (-not (Test-Path $workerScript)) {
    Write-StackLog "Brak start-queue-worker.ps1 — pomijam worker"
    return
  }
  & $workerScript -ComfyRoot $root
}

Write-StackLog "=== start-comfy-stack root=$root ==="
Start-ComfyIfNeeded
Start-WorkerIfNeeded
Write-StackLog "=== stack gotowy ==="
Write-Host ""
Write-Host "ComfyUI: http://${Listen}:${Port}" -ForegroundColor Cyan
Write-Host "Panel (Vercel) łączy się przez Tailscale Funnel (stały adres, ustawiany raz):" -ForegroundColor Cyan
Write-Host "  tailscale funnel status   # sprawdź, czy Funnel wskazuje na 127.0.0.1:${Port}" -ForegroundColor Cyan
