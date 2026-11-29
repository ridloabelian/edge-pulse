const SAFE_ORIGIN_RE = /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;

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

function Send-EdgePulseMetrics {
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
  Invoke-RestMethod -Method Post -Uri "$Endpoint/api/v1/ingest" -Headers $headers -ContentType "application/json" -Body $payload -TimeoutSec 15 | Out-Null
}

if ($Once) {
  Send-EdgePulseMetrics -Endpoint $Url -BearerToken $Token -ReportInterval $Interval -ProbeTargets $Targets
  exit 0
}

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
\$safeUrl = $Url.Replace("'", "''")
\$safeToken = $Token.Replace("'", "''")
\$safeTargets = $Targets.Replace("'", "''")
Set-Content -Path $AgentPath -Value @"
\`$ErrorActionPreference = 'SilentlyContinue'
while (\`$true) {
  try {
    & ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -Uri '$safeUrl/agent/install.ps1').Content)) -Url '$safeUrl' -Token '$safeToken' -Interval $Interval -Targets '$safeTargets' -Once
  } catch {}
  Start-Sleep -Seconds $([math]::Max(5, $Interval - 1))
}
"@ -Encoding UTF8

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \`"$AgentPath\`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Installed Windows Scheduled Task: $TaskName"
`;
}
