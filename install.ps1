# SpaceApp one-command install for Windows:  irm https://spaceapp.dev/install.ps1 | iex
# Installs Node.js LTS with winget when Node.js 20.11 or newer is missing, verifies the run-spaceapp launcher against the
# Ed25519-signed launcher manifest (fail closed, as install.sh does) and runs it.
$ErrorActionPreference = 'Stop'

$ManifestUrl = 'https://github.com/oll4com/spaceapp/releases/latest/download/launcher-manifest.txt'
# Release signing key and rollback guard: keep both equal to PUBKEY and MIN_LAUNCHER_VERSION in install.sh.
$PubKey = 'MCowBQYDK2VwAyEAWPfIO3NC6B6W7nblfsAZP4PbviPNSgZlwXErazVaNL4='
$MinLauncherVersion = '1.3.0'

function Test-Node {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $false }
  $v = [version](& node -p "process.versions.node")
  return $v -ge [version]'20.11.0'
}

if (-not (Test-Node)) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw 'Node.js 20.11 or newer is required. Install it from https://nodejs.org and run this command again.'
  }
  Write-Host 'Installing Node.js LTS with winget. Windows will ask for permission: if no window appears, click the shield icon on the taskbar.'
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
  $wingetExit = $LASTEXITCODE
  # winget updates PATH for new shells only: put that PATH first, so the new Node.js wins over an old one of this session,
  # then the entries only this session has.
  $env:Path = (@([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path) -split ';' |
    Where-Object { $_ } | Select-Object -Unique) -join ';'
  if (-not (Test-Node)) {
    # Not failures: no newer version, package already installed, another version installed, a higher version installed, restart needed.
    if ($wingetExit -notin 0, -1978335189, -1978335135, -1978334963, -1978334962, -1978334967) {
      throw "winget could not install Node.js LTS (exit code $wingetExit). Install Node.js 20.11 or newer from https://nodejs.org and run this command again."
    }
    $old = Get-Command node -ErrorAction SilentlyContinue
    if ($old) { throw "An older Node.js comes first on PATH: $($old.Source). Update or remove it, open a new PowerShell window and run this command again." }
    throw 'Node.js was installed but is not on PATH yet. Open a new PowerShell window (restart Windows if winget asked for it) and run this command again.'
  }
}

# Not a temp folder: after a Windows restart (WSL setup) the launcher resumes from this same path.
$dir = Join-Path $env:LOCALAPPDATA 'run-spaceapp'
New-Item -ItemType Directory -Force $dir | Out-Null
Invoke-WebRequest -UseBasicParsing $ManifestUrl -OutFile "$dir\manifest.txt"
Invoke-WebRequest -UseBasicParsing "$ManifestUrl.sig" -OutFile "$dir\manifest.txt.sig"
# Windows PowerShell 5.1 has no Ed25519; Node.js does. No double quotes in the script: 5.1 drops them from native arguments.
node -e "const c = require('crypto'), f = require('fs'); const [m, k] = process.argv.slice(1); process.exit(c.verify(null, f.readFileSync(m), { key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }, Buffer.from(f.readFileSync(m + '.sig', 'utf8').trim(), 'base64')) ? 0 : 1)" "$dir\manifest.txt" $PubKey
if ($LASTEXITCODE -ne 0) { throw 'The launcher manifest signature does not verify; nothing was installed.' }
$manifest = @(Get-Content "$dir\manifest.txt")
if ($manifest[0] -cne 'spaceapp-launcher-manifest 1') { throw 'Unknown launcher manifest format; nothing was installed.' }
$entry = $manifest | Select-String -CaseSensitive '^launcher run-spaceapp (\d+\.\d+\.\d+) ([0-9a-f]{64})$' | Select-Object -First 1
if (-not $entry) { throw 'The launcher manifest has no valid run-spaceapp entry; nothing was installed.' }
$version, $sha256 = $entry.Matches[0].Groups[1, 2].Value
if ([version]$version -lt [version]$MinLauncherVersion) {
  throw "The launcher manifest names run-spaceapp $version, older than $MinLauncherVersion; nothing was installed."
}
Invoke-WebRequest -UseBasicParsing "https://registry.npmjs.org/run-spaceapp/-/run-spaceapp-$version.tgz" -OutFile "$dir\launcher.tgz"
if ((Get-FileHash "$dir\launcher.tgz" -Algorithm SHA256).Hash -ne $sha256) { throw "Checksum mismatch for run-spaceapp $version; nothing was installed." }
# A clean folder: only files of the verified package may run.
$launcher = "$dir\$version"
if (Test-Path $launcher) { Remove-Item -Recurse -Force $launcher }
New-Item -ItemType Directory $launcher | Out-Null
# Relative paths: tar.exe garbles a user folder name outside the system code page. System32: Git's tar reads C: as a host.
Push-Location $launcher
try { & "$env:SystemRoot\System32\tar.exe" -xzf ..\launcher.tgz --strip-components=1 } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw "Could not unpack run-spaceapp $version (tar exit code $LASTEXITCODE)." }
Write-Host "run-spaceapp $version verified against the signed manifest."

# No exit: under `irm | iex` it closes the user's own window and the launcher's last messages with it (Windows rc5 re-test 19/12, N2).
node "$launcher\bin\spaceapp.mjs" install @args
