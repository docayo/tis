Set-Location $PSScriptRoot
$fail = 0
Get-ChildItem -File -Filter *.js | ForEach-Object {
  node --check $_.FullName
  if ($LASTEXITCODE -ne 0) { Write-Host "❌ $($_.Name)" -ForegroundColor Red; $fail = 1 }
}
if ($fail -eq 0) { Write-Host "✅ All JS syntax OK." -ForegroundColor Green }
