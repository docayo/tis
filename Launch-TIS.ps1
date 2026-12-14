# Launch VS Code into the TIS workspace, wait until VS Code closes,
# then stamp the session record. Desktop shortcut targets this script.

$ErrorActionPreference = "Continue"
$repo = "C:\Users\LENOVO\tis-portal"
$ws   = Join-Path $repo "tis.code-workspace"
$instr = Join-Path $repo "TIS-AI-INSTRUCTIONS.md"
Set-Location $repo

# Launch VS Code on the workspace and pre-open the instructions tab.
Start-Process -FilePath "code" -ArgumentList @($ws, $instr) | Out-Null

# Give VS Code time to come up.
Start-Sleep -Seconds 4

# Wait until VS Code is fully closed (no Code.exe left).
# Safety: give up after 12 hours of waiting.
$deadline = (Get-Date).AddHours(12)
while ((Get-Date) -lt $deadline) {
    $procs = Get-Process -Name "Code" -ErrorAction SilentlyContinue
    if (-not $procs) { break }
    Start-Sleep -Seconds 5
}

# VS Code has closed - stamp the session (prompts for optional note).
& (Join-Path $repo "Stamp-Session.ps1")
