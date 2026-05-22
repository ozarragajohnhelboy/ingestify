# Run BT Upload stress tests from backend/
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")
python -m pip install -q -r tests/bt-upload-stress-testing/requirements-stress.txt
python tests/bt-upload-stress-testing/stress_runner.py @args
exit $LASTEXITCODE
