$ErrorActionPreference = "Continue"
$Ref = "DEV-192-update-all-ui-formats-to-match-pr-ns-current-setup"

$TicketFiles = @{
  "DEV-210" = @(
    "backend/app/config.py",
    "backend/app/bt/ingestify/plot_jobs.py",
    "backend/app/routers/upload.py",
    "backend/tests/routers/upload/test_upload_limits.py",
    "backend/tests/ingest/test_upload_safety.py",
    "frontend/src/api/upload.js",
    "frontend/src/lib/plotBulkChunks.js",
    "frontend/src/lib/networkRetry.js",
    "frontend/src/lib/executeResumableUpload.js",
    "frontend/src/lib/gcsResumable.js",
    "frontend/src/lib/fileHash.js",
    "frontend/src/lib/connectivityProbe.js",
    "frontend/src/components/BtDataVisual.jsx",
    "frontend/src/components/BtVolumeLineChart.jsx",
    "frontend/tests/lib/plotBulkChunks/plotBulkChunks.test.js",
    "frontend/tests/lib/networkRetry/networkRetry.test.js",
    "frontend/tests/lib/executeResumableUpload/executeResumableUpload.test.js",
    "frontend/tests/lib/gcsResumable/gcsResumable.test.js",
    "frontend/tests/lib/fileHash/fileHash.test.js",
    "frontend/tests/lib/uploadErrors/uploadErrors.test.js",
    "frontend/tests/lib/connectivityProbe/connectivityProbe.test.js"
  )
  "DEV-211" = @(
    "frontend/src/lib/btFolderValidation.js",
    "frontend/tests/lib/btFolderValidation/btFolderValidation.test.js"
  )
  "DEV-212" = @(
    "frontend/src/lib/btFolderValidation.js",
    "frontend/tests/lib/btFolderValidation/btFolderValidation.test.js"
  )
  "DEV-213" = @(
    "frontend/src/lib/dailyPeakBlocks.js",
    "frontend/src/lib/peakStatsTable.js",
    "frontend/src/components/mcAnalytics/utils.js",
    "frontend/tests/lib/dailyPeakBlocks/dailyPeakBlocks.test.js",
    "frontend/tests/lib/peakStatsTable/peakStatsTable.test.js"
  )
  "DEV-214" = @(
    "backend/app/bt/bt_validate.py",
    "backend/app/routers/upload.py",
    "backend/tests/services/bt_validate/test_source_file_issues_from_bytes.py",
    "frontend/src/hooks/useBtUpload.js",
    "frontend/src/components/RawUploadWorkspace.jsx",
    "frontend/tests/lib/deliverableUploadHelpers/deliverableUploadHelpers.test.js"
  )
  "DEV-215" = @(
    "frontend/src/components/TrjAnalytics.jsx"
  )
  "DEV-216" = @(
    "frontend/src/lib/analyticsGapSpans.js",
    "frontend/tests/lib/analyticsGapSpans/analyticsGapSpans.test.js"
  )
  "DEV-217" = @(
    "backend/app/routers/trj_ingest.py",
    "backend/app/trj/trj_validate.py",
    "backend/tests/services/trj_job_trans_validate/test_trj_job_trans_validate.py",
    "frontend/src/App.jsx",
    "frontend/src/api/upload.js",
    "frontend/src/components/TrjAnalytics.jsx",
    "frontend/src/components/McAnalytics.jsx",
    "frontend/src/components/RawUploadWorkspace.jsx",
    "frontend/src/components/analytics/AnalyticsDateFilter.jsx",
    "frontend/src/components/analytics/AnalyticsFiltersButton.jsx",
    "frontend/src/components/analytics/DailyStatsPaginationControls.jsx",
    "frontend/src/components/analytics/ScalableAnalyticsDateSelect.jsx",
    "frontend/src/components/mcAnalytics/McDailyStatisticsPanel.jsx",
    "frontend/src/components/mcAnalytics/McPeakHoursTab.jsx",
    "frontend/src/components/mcAnalytics/useMcAnalyticsData.js",
    "frontend/src/components/mcAnalytics/utils.js",
    "frontend/src/hooks/TRJupload.js",
    "frontend/src/hooks/useBtUpload.js",
    "frontend/src/lib/analyticsDailyStatsPagination.js",
    "frontend/src/lib/analyticsDateFilter.js",
    "frontend/src/lib/analyticsPerformance.js",
    "frontend/src/lib/trjAnalyticsRows.js",
    "frontend/tests/lib/analyticsDailyStatsPagination/analyticsDailyStatsPagination.test.js",
    "frontend/tests/lib/analyticsDateFilter/analyticsDateFilter.test.js",
    "frontend/tests/lib/analyticsPerformance/analyticsPerformance.test.js",
    "frontend/tests/lib/trjAnalyticsRows/trjAnalyticsRows.test.js",
    "frontend/vite.config.js"
  )
}

$Messages = @{
  "DEV-210" = "Batch BT validate/plot requests to avoid HTTP 429 rate limits on multi-location uploads."
  "DEV-211" = "Treat singular/plural class names as equivalent when validating classifications across locations."
  "DEV-212" = "Make BT vehicle classification matching case-insensitive."
  "DEV-213" = "Fix blank AM/PM legend rendering for valid period/peak entries in Statistics-per-Day views."
  "DEV-214" = "Surface all Data Quality tab findings as upload-page notifications."
  "DEV-215" = "Fix Day and Date label overlap in the Traffic Pattern heatmap."
  "DEV-216" = "Fix layout overlap between missing-file and existing-file indicators in Peak Hours charts."
  "DEV-217" = "Prevent backend crashes during TRJ ingestion of large file sets with server-side analytics aggregation and frontend guardrails."
}

function New-TicketBranch {
  param(
    [string]$Ticket,
    [string[]]$KeepFiles
  )

  Write-Host "`n=== $Ticket ===" -ForegroundColor Cyan
  git checkout main 2>&1 | Out-Null
  git branch -D $Ticket 2>&1 | Out-Null
  git checkout -b $Ticket 2>&1 | Out-Null

  foreach ($file in $KeepFiles) {
    git checkout $Ref -- $file 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "WARN: could not checkout $file from $Ref" -ForegroundColor Yellow
    }
  }

  if ($Ticket -eq "DEV-211") {
    git checkout 361dad7 -- frontend/src/lib/btFolderValidation.js frontend/tests/lib/btFolderValidation/btFolderValidation.test.js
  }

  if ($Ticket -eq "DEV-212") {
    git checkout 361dad7 -- frontend/src/lib/btFolderValidation.js frontend/tests/lib/btFolderValidation/btFolderValidation.test.js
    git diff 361dad7 d85fa19 -- frontend/tests/lib/btFolderValidation/btFolderValidation.test.js | git apply --whitespace=nowarn 2>&1 | Out-Null
    git diff 361dad7 d85fa19 -- frontend/src/lib/btFolderValidation.js | git apply --whitespace=nowarn 2>&1 | Out-Null
  }

  $status = git status --porcelain
  if (-not $status) {
    Write-Host "No changes for $Ticket - skipping commit" -ForegroundColor Yellow
    return
  }

  git add -A
  git commit -m "Fixed ticket $Ticket" -m $Messages[$Ticket]
  git push -u origin $Ticket --force-with-lease
  Write-Host "Pushed $Ticket ($((git diff --name-only main...HEAD).Count) files)" -ForegroundColor Green
}

foreach ($ticket in @("DEV-210","DEV-211","DEV-212","DEV-213","DEV-214","DEV-215","DEV-216","DEV-217")) {
  New-TicketBranch -Ticket $ticket -KeepFiles $TicketFiles[$ticket]
}

git checkout main 2>&1 | Out-Null
Write-Host "`nDone. Returned to main." -ForegroundColor Green
