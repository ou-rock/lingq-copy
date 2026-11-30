[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [ValidateSet('Preview', 'Install', 'Uninstall')]
    [string] $Mode = 'Preview'
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..')).Path
$cliPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'cli.mjs')).Path
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$hash = [System.Security.Cryptography.SHA256]::Create()
try {
    $identity = $account.User.Value + '|' + $repoRoot.ToLowerInvariant()
    $digest = $hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))
    $tag = [BitConverter]::ToString($digest, 0, 6).Replace('-', '')
} finally { $hash.Dispose() }
$taskName = "Immerso-WordImages-Weekly-$tag"
$description = "Collect the weekly Immerso word image review queue for $repoRoot"

if ($Mode -eq 'Uninstall') {
    if ($PSCmdlet.ShouldProcess($taskName, 'Unregister the current checkout weekly task')) {
        $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\'
        if ($task.Description -ne $description) { throw "Task description mismatch: $taskName" }
        Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
    }
    return
}

$nodePath = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$arguments = '"' + $cliPath + '" weekly'
$spec = [pscustomobject]@{
    TaskName         = $taskName
    RunAs            = $account.Name
    Execute          = $nodePath
    Arguments        = $arguments
    WorkingDirectory = $repoRoot
    Schedule         = 'Monday 18:00 (local time)'
    LogonType        = 'Interactive'
}
if ($Mode -eq 'Preview') { return $spec }
if ($PSCmdlet.ShouldProcess($taskName, 'Register a weekly task for the current user')) {
    $action = New-ScheduledTaskAction -Execute $nodePath -Argument $arguments -WorkingDirectory $repoRoot
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At ([datetime]::Today.AddHours(18))
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId $account.Name -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Description $description -Action $action -Trigger $trigger -Settings $settings -Principal $principal
}
