# Read-only Windows benchmark. Keep the same desktop layout and foreground workload.
# Run in PowerShell 7 with English performance counter names.
param([ValidateRange(5,86400)][int]$Seconds = 45)
$ErrorActionPreference = 'Stop'
$ids = @((Get-Process -Name Aura).Id)
$webviews = Get-CimInstance Win32_Process -Filter "name='msedgewebview2.exe'"
do {
    $count = $ids.Count
    $ids += @($webviews | Where-Object {
        $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids
    } | Select-Object -ExpandProperty ProcessId)
} while ($count -ne $ids.Count)

$pattern = '^pid_(' + ($ids -join '|') + ')_'
$engines = (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples |
    Where-Object { $_.InstanceName -match $pattern -and $_.InstanceName -match 'engtype_3d$' }
if (!$engines) { throw 'No Aura 3D engine counters found.' }
$processes = (Get-Counter '\Process(*)\ID Process').CounterSamples |
    Where-Object { $_.CookedValue -in $ids }
if ($processes.Count -ne $ids.Count) { throw 'Incomplete process counters.' }
$paths = @($engines.Path) + @($processes.Path)
$paths += @($processes.Path | ForEach-Object { $_ -replace 'id process$', 'working set - private' })
$last = $null
Get-Counter -Counter $paths -SampleInterval 1 -MaxSamples ($Seconds + 1) | ForEach-Object {
    $samples = $_.CounterSamples
    $owners = $samples | Where-Object Path -Match 'id process$'
    if (Compare-Object $ids @($owners.CookedValue | ForEach-Object { [int]$_ })) {
        throw 'Process counter instances changed. Restart sampling.'
    }
    $p = Get-Process -Id $ids
    $cpu = ($p | Measure-Object CPU -Sum).Sum
    $now = [datetime]::UtcNow
    if ($null -ne $last) {
        $gpu = ($samples | Where-Object InstanceName -Match $pattern | Measure-Object CookedValue -Sum).Sum
        $private = ($samples | Where-Object Path -Match 'working set - private$' | Measure-Object CookedValue -Sum).Sum
        [pscustomobject]@{
            cpu = [math]::Round(100 * ($cpu - $last) / ($now - $prev).TotalSeconds / [environment]::ProcessorCount, 3)
            gpu = $gpu
            privateMB = [math]::Round($private / 1MB, 1)
            commitMB = [math]::Round(($p | Measure-Object PM -Sum).Sum / 1MB, 1)
        }
    }
    $last = $cpu
    $prev = $now
}
