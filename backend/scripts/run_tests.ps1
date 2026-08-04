# Run backend unit tests with coverage gate (70%). Exit code non-zero if tests or coverage fail.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host "Installing test dependencies (pytest, pytest-cov)..." -ForegroundColor Cyan
python -m pip install -q -r requirements.txt

python -c "import pytest_cov" 2>$null
if ($LASTEXITCODE -ne 0) {
  Write-Host "ERROR: pytest-cov is not installed. Run: pip install -r requirements.txt" -ForegroundColor Red
  exit 1
}

$cargo = Get-Command cargo -ErrorAction SilentlyContinue
if ($cargo) {
  Write-Host "Running Rust ingest-worker unit tests (cargo test)..." -ForegroundColor Cyan
  & cargo test --manifest-path (Join-Path $PWD "rust-ingest\Cargo.toml")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "cargo not found — skipping direct Rust unit tests (pytest will skip tests/rust_ingest)." -ForegroundColor Yellow
}

Write-Host "Running pytest with coverage (70% minimum)..." -ForegroundColor Cyan
python -m pytest @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
python scripts/coverage_report.py
exit $LASTEXITCODE
