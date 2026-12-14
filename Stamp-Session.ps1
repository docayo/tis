param(
  [string]$Note = ""
)

# Stamp a session-close record into SESSION-NOTES.md and commit+push it.
# Safe to run anytime. Prompts for a note if none supplied and a console is present.

$ErrorActionPreference = "Continue"
$repo = "C:\Users\LENOVO\tis-portal"
Set-Location $repo

if ([string]::IsNullOrWhiteSpace($Note)) {
    if ($Host.Name -eq "ConsoleHost") {
        $Note = Read-Host "Optional note for this session (blank = timestamp only)"
    }
}

$stamp = Get-Date -Format "yyyy-MM-dd HH:mm"
$changed = ""
try { $changed = (git status --porcelain 2>$null) -join "; " } catch {}
if ([string]::IsNullOrWhiteSpace($changed)) { $changed = "none" }

$line = "- [$stamp] Session closed. Changed files: $changed"
if (-not [string]::IsNullOrWhiteSpace($Note)) { $line += " | Note: $Note" }

Add-Content -Path "SESSION-NOTES.md" -Value $line -Encoding UTF8
Write-Host "Appended to SESSION-NOTES.md: $line"

# Commit + push (2a). Skip quietly if nothing changed.
try {
    git add SESSION-NOTES.md 2>$null
    $dirty = git status --porcelain 2>$null
    if (-not [string]::IsNullOrWhiteSpace($dirty)) {
        git commit -m "chore(session): close stamp $stamp" 2>$null | Out-Null
    }
    git push origin main 2>$null | Out-Null
    Write-Host "Committed and pushed session record."
} catch {
    Write-Host "Git step skipped: $($_.Exception.Message)"
}
