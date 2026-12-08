param(
    [string]$ExtensionId,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This installer requires Windows.' }
$HostName = 'com.aiquotabar.host'
$StoreExtensionId = 'ichlhjfankdhehghcggkfbleepcogoml'
$ArchiveUrl = 'https://codeload.github.com/LSapee/ai-quota-bar/zip/refs/heads/main'
if ($env:AIQ_ARCHIVE_URL) { $ArchiveUrl = $env:AIQ_ARCHIVE_URL }
$StateDir = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.ai-quota'
if ($env:AIQ_STATE_DIR) { $StateDir = [IO.Path]::GetFullPath($env:AIQ_STATE_DIR) }
$BinDir = Join-Path $StateDir 'bin'
$AppDir = Join-Path $StateDir 'app'
$ManifestPath = Join-Path $StateDir "$HostName.json"
$ExtensionMarker = Join-Path $StateDir 'extension-connected'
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

function Install-AppFiles {
    $TempDir = Join-Path $StateDir ('download-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $TempDir | Out-Null
    try {
        Write-Host 'Downloading aiq...'
        $ProgressPreference = 'SilentlyContinue'
        $Archive = Join-Path $TempDir 'source.zip'
        Invoke-WebRequest -Uri $ArchiveUrl -OutFile $Archive -UseBasicParsing
        Expand-Archive -LiteralPath $Archive -DestinationPath (Join-Path $TempDir 'source')
        $Root = Get-ChildItem -LiteralPath (Join-Path $TempDir 'source') -Directory | Select-Object -First 1
        $Downloaded = Join-Path $Root.FullName 'native-host'
        foreach ($Name in @('aiq', 'aiq_host.py', 'aiq_messages.py', 'aiq_windows.py')) {
            if (-not (Test-Path -LiteralPath (Join-Path $Downloaded $Name))) { throw "The downloaded files are incomplete: $Name" }
        }
        if (Test-Path -LiteralPath $AppDir) { Remove-Item -LiteralPath $AppDir -Recurse -Force }
        Move-Item -LiteralPath $Downloaded -Destination $AppDir
    } finally {
        Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($Uninstall) {
    if (Test-Path $RegistryPath) { Remove-Item $RegistryPath -Recurse -Force }
    foreach ($Path in @($ManifestPath, $ExtensionMarker, (Join-Path $BinDir 'aiq-host.bat'), (Join-Path $BinDir 'aiq.cmd'))) {
        if (Test-Path $Path) { Remove-Item $Path -Force }
    }
    if (Test-Path -LiteralPath $AppDir) { Remove-Item -LiteralPath $AppDir -Recurse -Force }
    $UserPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
    $Remaining = @($UserPath -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ine $BinDir.TrimEnd('\') })
    [Environment]::SetEnvironmentVariable('Path', ($Remaining -join ';'), 'User')
    Write-Host 'Uninstalled. Cached data and the pipe key remain in the state directory.'
    return
}

if ($ExtensionId -and $ExtensionId -cnotmatch '^[a-p]{32}$') {
    throw 'Copy the install command from the AI Quota Bar popup, or pass the 32-character extension ID using -ExtensionId.'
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

$SourceDir = $AppDir
if ($PSScriptRoot) {
    $LocalDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'native-host'
    if (Test-Path -LiteralPath (Join-Path $LocalDir 'aiq_host.py')) { $SourceDir = $LocalDir }
}
if ($SourceDir -eq $AppDir) { Install-AppFiles }

$HostLauncher = Join-Path $BinDir 'aiq-host.bat'
Write-PythonLauncher (Join-Path $BinDir 'aiq.cmd') (Join-Path $SourceDir 'aiq')
$Origins = @()
if (Test-Path -LiteralPath $ManifestPath) {
    $Origins += @((Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json).allowed_origins)
}
foreach ($Id in @($ExtensionId, $StoreExtensionId)) {
    if ($Id) { $Origins += "chrome-extension://$Id/" }
}
$Origins = @($Origins | Select-Object -Unique)
Write-PythonLauncher $HostLauncher (Join-Path $SourceDir 'aiq_host.py')
$Manifest = @{
    name = $HostName
    description = 'AI Quota Bar local bridge for the aiq CLI'
    path = $HostLauncher
    type = 'stdio'
    allowed_origins = $Origins
} | ConvertTo-Json
[IO.File]::WriteAllText($ManifestPath, $Manifest, $Utf8)
New-Item -Path $RegistryPath -Force | Out-Null
Set-Item -Path $RegistryPath -Value $ManifestPath
if ($ExtensionId) { New-Item -ItemType File -Path $ExtensionMarker -Force | Out-Null }

$UserPath = [string][Environment]::GetEnvironmentVariable('Path', 'User')
if (@($UserPath -split ';' | Where-Object { $_.TrimEnd('\') -ieq $BinDir.TrimEnd('\') }).Count -eq 0) {
    [Environment]::SetEnvironmentVariable('Path', ($UserPath.TrimEnd(';') + ';' + $BinDir).TrimStart(';'), 'User')
}
$env:Path = "$BinDir;$env:Path"
if ($ExtensionId) {
    Write-Host 'Installed. Reopen the AI Quota Bar popup to connect.'
} else {
    Write-Host 'Installed. aiq reads usage from Claude Code, Codex and agy when they are signed in.'
    Write-Host 'It connects automatically if you install AI Quota Bar from the Chrome Web Store.'
}
Write-Host "CLI: $BinDir\aiq.cmd"
Write-Host 'Open a new terminal to use aiq from PATH.'
