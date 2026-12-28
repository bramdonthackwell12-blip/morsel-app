# Sets up the two GitHub Actions secrets the Backup workflow needs. Run it yourself in
# PowerShell. The values go straight from this PC to GitHub, never into chat or the repo.
#
#   powershell -ExecutionPolicy Bypass -File scripts\backup\setup-secrets.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\backup\setup-secrets.ps1 -DatabaseUrlOnly
#
# 1. Makes a new SSH key, adds its public half to morsel-backups as a deploy key that can
#    write, stores the private half in this repo as BACKUP_DEPLOY_KEY, then deletes both
#    files from this PC. -DatabaseUrlOnly skips this step.
# 2. Asks you to paste the database connection string, checks it for the usual mistakes,
#    and stores it as SUPABASE_DB_URL.
#
# Running it again replaces the secrets. After a new deploy key, delete the old one: the
# script lists them at the end.
#
# Needs the GitHub CLI signed in as the repos' owner (gh auth status).
param([switch]$DatabaseUrlOnly)

$ErrorActionPreference = 'Stop'
$repo = gh repo view --json nameWithOwner --jq .nameWithOwner
if ($LASTEXITCODE -ne 0) { throw 'Run this inside your copy of the repo, with the GitHub CLI signed in' }
$backups = ($repo -split '/')[0] + '/morsel-backups'
# The dumps hold your diary and your password's hash, and these repos' run logs follow their visibility.
foreach ($name in $repo, $backups) {
    $visibility = gh repo view $name --json visibility --jq .visibility
    if ($LASTEXITCODE -ne 0) { throw "Couldn't find $name. Make it first, as docs/restore.md says" }
    if ($visibility -ne 'PRIVATE') { throw "$name is $visibility. Make it private before turning backups on" }
}
$config = Get-Content -Raw (Join-Path $PSScriptRoot '..\..\morsel.config.json') | ConvertFrom-Json
$projectRef = ([uri]$config.supabaseUrl).Host.Split('.')[0]

if (-not $DatabaseUrlOnly) {
    $dir = Join-Path ([IO.Path]::GetTempPath()) ('morsel-backup-' + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $dir | Out-Null
    $key = Join-Path $dir 'key'
    try {
        Write-Host 'Step 1 of 2: deploy key for morsel-backups'
        # One argument string, so the empty passphrase survives every PowerShell version.
        $keygen = Start-Process -FilePath 'ssh-keygen' -NoNewWindow -Wait -PassThru `
            -ArgumentList "-q -t ed25519 -N `"`" -C `"morsel nightly backup`" -f `"$key`""
        if ($keygen.ExitCode -ne 0) { throw 'ssh-keygen failed' }

        gh repo deploy-key add "$key.pub" --repo $backups --allow-write `
            --title ('morsel nightly backup ' + (Get-Date -Format 'yyyy-MM-dd'))
        if ($LASTEXITCODE -ne 0) { throw 'Adding the deploy key failed' }

        Get-Content -Raw -Path $key | gh secret set BACKUP_DEPLOY_KEY --repo $repo
        if ($LASTEXITCODE -ne 0) { throw 'Saving BACKUP_DEPLOY_KEY failed' }
        Write-Host 'Saved BACKUP_DEPLOY_KEY.'
    }
    finally {
        Remove-Item -Recurse -Force -Path $dir
    }
    Write-Host ''
}

# Returns what's wrong with a connection string, or $null if it looks right.
function Test-DatabaseUrl([string]$url) {
    if ($url -notmatch '^postgres(ql)?://') { return 'It should start with postgresql://' }
    $at = $url.LastIndexOf('@')
    if ($at -lt 0) { return 'It has no @ before the host' }
    $credentials = $url.Substring(0, $at)
    if ($credentials -match 'YOUR-PASSWORD') { return 'It still has the [YOUR-PASSWORD] placeholder. Put your database password there' }
    if ($credentials -match '[\[\]]') { return 'It has [ or ] around the password. Remove the brackets, keep the password' }
    if ($credentials.Substring($credentials.IndexOf('//') + 2) -match '@') { return 'The password has an @. Write it as %40, or reset the password to letters and digits' }
    if ($credentials -notmatch "postgres\.$projectRef") { return "The user should be postgres.$projectRef. Copy the Session pooler string, not the direct one" }
    if ($url -match ':6543/') { return 'That is the Transaction pooler (port 6543). Choose Session pooler (port 5432)' }
    return $null
}

Write-Host 'Step 2 of 2: database connection string'
Write-Host 'In Supabase, open the morsel project, press Connect at the top, choose'
Write-Host 'Session pooler, and copy the URI. It looks like'
Write-Host "  postgresql://postgres.${projectRef}:[YOUR-PASSWORD]@aws-...pooler.supabase.com:5432/postgres"
Write-Host 'Replace [YOUR-PASSWORD], brackets included, with your database password.'
Write-Host 'Nothing shows as you paste. The string stays on this PC until it goes to GitHub.'
while ($true) {
    $secure = Read-Host -AsSecureString 'Connection string'
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $problem = Test-DatabaseUrl $url
    if (-not $problem) { break }
    Write-Host "Not saved. $problem. Try again, or press Ctrl+C to stop." -ForegroundColor Yellow
}
# Piped, so the string never appears on a command line. gh trims the newline.
$url | gh secret set SUPABASE_DB_URL --repo $repo
$saved = $LASTEXITCODE
$url = $null
if ($saved -ne 0) { throw 'Saving SUPABASE_DB_URL failed' }

Write-Host ''
Write-Host 'Done. Secrets in morsel (names only):'
gh secret list --repo $repo
if (-not $DatabaseUrlOnly) {
    Write-Host ''
    Write-Host 'Deploy keys on morsel-backups. If you ran this before, delete the older one with'
    Write-Host "  gh repo deploy-key delete <id> --repo $backups"
    gh repo deploy-key list --repo $backups
}
