# SpaceApp one-command install for Windows:  irm https://spaceapp.dev/install.ps1 | iex
# Installs Node.js LTS with winget when Node.js 20.11 or newer is missing, then runs the run-spaceapp launcher.
# shortcut: unlike install.sh this does not check the Ed25519 launcher manifest (Windows PowerShell 5.1 has no Ed25519);
# npm's own registry integrity applies. Upgrade when the launcher ships its own manifest check.
$ErrorActionPreference = 'Stop'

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
  Write-Host 'Installing Node.js LTS with winget...'
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
  # winget updates PATH for new shells only: reload it for this one.
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (Test-Node)) { throw 'Node.js was installed but is not on PATH yet. Open a new PowerShell window and run this command again.' }
}

# npx.cmd: PowerShell's execution policy blocks npx.ps1 on a clean Windows.
# No exit: under `irm | iex` it closes the user's own window and the launcher's last messages with it (Windows rc5 re-test 19/12, N2).
npx.cmd --yes run-spaceapp@latest install @args
