const SAFE_ORIGIN_RE = /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;

const COLLECTOR_FN = `function Send-EdgePulseMetrics {
  param([string]$Endpoint, [string]$BearerToken, [int]$ReportInterval, [string]$ProbeTargets)

  $os = Get-CimInstance Win32_OperatingSystem
  $cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
  if ($null -eq $cpu) { $cpu = 0 }
  $cpuInfo = Get-CimInstance Win32_Processor | Select-Object -First 1
  $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($env:SystemDrive)'" | Select-Object -First 1
  $diskTotalGb = if ($disk) { [math]::Round($disk.Size / 1GB, 2) } else { 0 }
  $diskUsedGb = if ($disk) { [math]::Round(($disk.Size - $disk.FreeSpace) / 1GB, 2) } else { 0 }

  $ramTotalMb = [math]::Round($os.TotalVisibleMemorySize / 1024, 2)
  $ramUsedMb = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1024, 2)
  $uptimeS = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalSeconds)

  $rx1 = (Get-NetAdapterStatistics | Measure-Object -Property ReceivedBytes -Sum).Sum
  $tx1 = (Get-NetAdapterStatistics | Measure-Object -Property SentBytes -Sum).Sum
  Start-Sleep -Seconds 1
  $rx2 = (Get-NetAdapterStatistics | Measure-Object -Property ReceivedBytes -Sum).Sum
  $tx2 = (Get-NetAdapterStatistics | Measure-Object -Property SentBytes -Sum).Sum

  $probes = @()
  if ($ProbeTargets) {
    $ping = New-Object System.Net.NetworkInformation.Ping
    foreach ($entry in ($ProbeTargets -split ',')) {
      $trimmed = $entry.Trim()
      if (-not $trimmed) { continue }
      $parts = $trimmed -split '=', 2
      $pName = if ($parts.Count -eq 2) { $parts[0].Trim() } else { $trimmed }
      $pHost = if ($parts.Count -eq 2) { $parts[1].Trim() } else { $trimmed }
      $pHost = ($pHost -split ':', 2)[0]
      $ms = $null
      try {
        $reply = $ping.Send($pHost, 2000)
        if ($reply.Status -eq 'Success') { $ms = [double]$reply.RoundtripTime }
      } catch {}
      $probes += @{ name = $pName; target = $pHost; ms = $ms }
    }
  }

  $payload = @{
    cpu = [math]::Round([double]$cpu, 2)
    ram_total_mb = $ramTotalMb
    ram_used_mb = $ramUsedMb
    disk_total_gb = $diskTotalGb
    disk_used_gb = $diskUsedGb
    net_rx_bps = [math]::Max(0, [double]($rx2 - $rx1))
    net_tx_bps = [math]::Max(0, [double]($tx2 - $tx1))
    net_rx_bytes = [double]$rx2
    net_tx_bytes = [double]$tx2
    tcp_conn = (Get-NetTCPConnection -ErrorAction SilentlyContinue | Measure-Object).Count
    procs = (Get-Process | Measure-Object).Count
    uptime_s = $uptimeS
    os = $os.Caption
    arch = $env:PROCESSOR_ARCHITECTURE
    kernel = $os.Version
    cpu_model = $cpuInfo.Name.Trim()
    cpu_cores = [int]$cpuInfo.NumberOfLogicalProcessors
    agent_version = "ep-ps/0.1.0"
    probes = $probes
  } | ConvertTo-Json -Depth 4 -Compress

  $headers = @{ Authorization = "Bearer $BearerToken" }
  return Invoke-RestMethod -Method Post -Uri "$Endpoint/api/v1/ingest" -Headers $headers -ContentType "application/json" -Body $payload -TimeoutSec 15
}`;

export function renderPowerShellInstallScript(origin: string): string {
  const baseUrl = origin.replace(/\/+$/, '');
  if (!SAFE_ORIGIN_RE.test(baseUrl)) {
    throw new Error('Invalid origin for PowerShell install script');
  }
  return `param(
  [string]$Url = "${baseUrl}",
  [string]$Token = "",
  [int]$Interval = 60,
  [string]$Targets = "",
  [switch]$Once,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "edge-pulse"
$AgentPath = Join-Path $InstallDir "agent.ps1"
$ConfigPath = Join-Path $InstallDir "config.json"
$TaskName = "EdgePulseAgent"

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
  if (Test-Path $InstallDir) {
    Remove-Item -Recurse -Force $InstallDir
  }
  Write-Host "edge-pulse PowerShell agent uninstalled."
  exit 0
}

if (-not $Token) {
  throw "Parameter -Token is required."
}

$Url = $Url.TrimEnd('/')

${COLLECTOR_FN}

if ($Once) {
  $null = Send-EdgePulseMetrics -Endpoint $Url -BearerToken $Token -ReportInterval $Interval -ProbeTargets $Targets
  exit 0
}

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
@{
  url = $Url
  token = $Token
  interval = [math]::Max(10, $Interval)
  targets = $Targets
} | ConvertTo-Json -Compress | Set-Content -Path $ConfigPath -Encoding UTF8

$AgentScript = @'
$ErrorActionPreference = 'SilentlyContinue'
$ConfigPath = Join-Path $PSScriptRoot 'config.json'
$cfg = Get-Content -Path $ConfigPath -Raw | ConvertFrom-Json
$epUrl = ([string]$cfg.url).TrimEnd('/')
$epToken = [string]$cfg.token
$epInterval = if ([int]$cfg.interval -ge 10) { [int]$cfg.interval } else { 60 }
$epTargets = [string]$cfg.targets

${COLLECTOR_FN}

while ($true) {
  try {
    $ack = Send-EdgePulseMetrics -Endpoint $epUrl -BearerToken $epToken -ReportInterval $epInterval -ProbeTargets $epTargets
    if ($ack) {
      if ($ack.report_interval_s -and [int]$ack.report_interval_s -ge 10) {
        $epInterval = [int]$ack.report_interval_s
      }
      if ($null -ne $ack.ping_targets -and [string]$ack.ping_targets) {
        $epTargets = [string]$ack.ping_targets
      }
    }
  } catch {}
  Start-Sleep -Seconds ([math]::Max(5, $epInterval - 1))
}
'@
Set-Content -Path $AgentPath -Value $AgentScript -Encoding UTF8

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \\"$AgentPath\\""
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Installed Windows Scheduled Task: $TaskName"
`;
}
