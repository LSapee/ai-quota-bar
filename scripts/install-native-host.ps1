param(
    [string]$ExtensionId,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This installer requires Windows.' }
$HostName = 'com.aiquotabar.host'
$RootDir = Split-Path -Parent $PSScriptRoot
$StateDir = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.ai-quota'
if ($env:AIQ_STATE_DIR) { $StateDir = [IO.Path]::GetFullPath($env:AIQ_STATE_DIR) }
$BinDir = Join-Path $StateDir 'bin'
$ManifestPath = Join-Path $StateDir "$HostName.json"
$RegistryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-PythonLauncher([string]$Path, [string]$ScriptPath) {
    $PythonEscaped = $PythonBin.Replace('%', '%%')
    $ScriptEscaped = $ScriptPath.Replace('%', '%%')
    $StateEscaped = $StateDir.Replace('%', '%%')
    $Lines = @(
        '@echo off',
        'setlocal DisableDelayedExpansion',
        'chcp 65001 >nul',
        ('set "AIQ_STATE_DIR={0}"' -f $StateEscaped),
        ('"{0}" -X utf8 -u "{1}" %*' -f $PythonEscaped, $ScriptEscaped),
        'exit /b %errorlevel%'
    )
    [IO.File]::WriteAllText($Path, ($Lines -join "`r`n") + "`r`n", $Utf8)
}

if ($Uninstall) {
    if (Test-Path $RegistryPath) { Remove-Item $RegistryPath -Recurse -Force }
    foreach ($Path in @($ManifestPath, (Join-Path $BinDir 'aiq-host.bat'), (Join-Path $BinDir 'aiq.cmd'))) {
        if (Test-Path $Path) { Remove-Item $Path -Force }
    }
    $UserPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
    $Remaining = @($UserPath -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ine $BinDir.TrimEnd('\') })
    [Environment]::SetEnvironmentVariable('Path', ($Remaining -join ';'), 'User')
    Write-Host 'Uninstalled. Cached data and the pipe key remain in the state directory.'
    exit 0
}

if ($ExtensionId -cnotmatch '^[a-p]{32}$') {
    throw 'Pass the 32-character extension ID from chrome://extensions using -ExtensionId.'
}

$PythonBin = $null
foreach ($Candidate in @('py', 'python', 'python3')) {
    $Command = Get-Command $Candidate -CommandType Application -ErrorAction SilentlyContinue
    if (-not $Command) { continue }
    $Arguments = @('-c', 'import sys; assert sys.version_info >= (3, 9); print(sys.executable)')
    if ($Candidate -eq 'py') { $Arguments = @('-3') + $Arguments }
    $Detected = & $Command.Source @Arguments
    if ($LASTEXITCODE -eq 0 -and $Detected -and (Test-Path -LiteralPath "$Detected")) {
        $PythonBin = "$Detected"
        break
    }
}
if (-not $PythonBin) { throw 'Install Python 3.9 or newer, then run this installer again.' }

New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
$Sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$Acl = New-Object Security.AccessControl.DirectorySecurity
$Acl.SetOwner($Sid)
$Acl.SetAccessRuleProtection($true, $false)
$Rule = New-Object Security.AccessControl.FileSystemAccessRule(
    $Sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
)
$Acl.AddAccessRule($Rule)
Set-Acl -LiteralPath $StateDir -AclObject $Acl
New-Item -ItemType Directory -Path $BinDir -Force | Out-Null

$KeyPath = Join-Path $StateDir 'pipe.key'
if (-not (Test-Path $KeyPath)) {
    $KeyBytes = New-Object byte[] 32
    $Rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $Rng.GetBytes($KeyBytes) } finally { $Rng.Dispose() }
    [IO.File]::WriteAllBytes($KeyPath, $KeyBytes)
}

$HostLauncher = Join-Path $BinDir 'aiq-host.bat'
Write-PythonLauncher $HostLauncher (Join-Path $RootDir 'native-host\aiq_host.py')
Write-PythonLauncher (Join-Path $BinDir 'aiq.cmd') (Join-Path $RootDir 'native-host\aiq')
$Manifest = @{
    name = $HostName
    description = 'AI Quota Bar local bridge for the aiq CLI'
    path = $HostLauncher
    type = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[IO.File]::WriteAllText($ManifestPath, $Manifest, $Utf8)
New-Item -Path $RegistryPath -Force | Out-Null
Set-Item -Path $RegistryPath -Value $ManifestPath

$UserPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
if (@($UserPath -split ';' | Where-Object { $_.TrimEnd('\') -ieq $BinDir.TrimEnd('\') }).Count -eq 0) {
    [Environment]::SetEnvironmentVariable('Path', ($UserPath.TrimEnd(';') + ';' + $BinDir).TrimStart(';'), 'User')
}
$env:Path = "$BinDir;$env:Path"
Write-Host 'Installed. Reload AI Quota Bar at chrome://extensions.'
Write-Host "CLI: $BinDir\aiq.cmd"
Write-Host 'Open a new terminal to use aiq from PATH.'
