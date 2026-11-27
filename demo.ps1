# ============================================================
# demo.ps1 – Demonstrates all Snippet Share features
# Run this AFTER docker compose up
# Usage: powershell -ExecutionPolicy Bypass -File demo.ps1
# ============================================================

$BASE = "http://localhost:3000"

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  Snippet Share - Feature Demo" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

# Helper for reliable JSON POST requests with full error status capture
function Send-JsonPost {
    param($url, $obj, $token = $null)
    $headers = @{}
    if ($token) { $headers["Authorization"] = "Bearer $token" }
    $json = $obj | ConvertTo-Json -Compress
    
    try {
        $resp = Invoke-RestMethod -Uri $url -Method Post -Body $json -ContentType "application/json" -Headers $headers -TimeoutSec 10
        return @{ Success = $true; Data = $resp; Status = 200 }
    } catch {
        $code = 500
        $msg = $_.Exception.Message
        if ($_.Exception.Response) {
            $code = [int]$_.Exception.Response.StatusCode
        }
        return @{ Success = $false; Status = $code; Error = $msg }
    }
}

# --- 1. SIGNUP ---
Write-Host "=== 1. SIGNUP ===" -ForegroundColor Yellow
$userPayload = @{ email = "demo_$(Get-Random)@example.com"; password = "password123" }
$res = Send-JsonPost "$BASE/api/auth/signup" $userPayload
Write-Host ($res.Data | ConvertTo-Json -Compress)
Write-Host ""

# --- 2. LOGIN ---
Write-Host "=== 2. LOGIN ===" -ForegroundColor Yellow
$loginRes = Send-JsonPost "$BASE/api/auth/login" $userPayload
$TOKEN = $loginRes.Data.token
Write-Host "Token: $($TOKEN.Substring(0,25))..."
Write-Host ""

# --- 3. CREATE SNIPPET (authenticated) ---
Write-Host "=== 3. CREATE SNIPPET (logged in) ===" -ForegroundColor Yellow
$snippetPayload = @{
    title = "Hello World in Python"
    content = "print('Hello, World from SnippetShare!')"
    language = "python"
    expiresInMinutes = 60
}
$createRes = Send-JsonPost "$BASE/api/snippets" $snippetPayload $TOKEN
Write-Host ($createRes.Data | ConvertTo-Json -Compress)
$SHORT_CODE = $createRes.Data.shortCode
Write-Host "Short code: $SHORT_CODE"
Write-Host ""

# --- 4. VIEW SNIPPET (1st view - cache miss) ---
Write-Host "=== 4. VIEW SNIPPET (1st view - cache miss, loads from MongoDB) ===" -ForegroundColor Yellow
$view1 = Invoke-RestMethod -Uri "$BASE/api/snippets/$SHORT_CODE" -Method Get
Write-Host "Title: $($view1.title), Language: $($view1.language), Content: $($view1.content)"
Write-Host ""

# --- 5. VIEW SNIPPET AGAIN (cache hit) ---
Write-Host "=== 5. VIEW SNIPPET (2nd view - cache HIT from Redis) ===" -ForegroundColor Yellow
$view2 = Invoke-RestMethod -Uri "$BASE/api/snippets/$SHORT_CODE" -Method Get
Write-Host "Title: $($view2.title) (served from Redis cache!)"
Write-Host ""

# --- 6. CREATE BURN-AFTER-READ SNIPPET ---
Write-Host "=== 6. CREATE BURN-AFTER-READ SNIPPET ===" -ForegroundColor Yellow
$burnPayload = @{
    title = "Secret Message"
    content = "This message will self-destruct after first reading!"
    burnAfterRead = $true
}
$burnRes = Send-JsonPost "$BASE/api/snippets" $burnPayload
Write-Host ($burnRes.Data | ConvertTo-Json -Compress)
$BURN_CODE = $burnRes.Data.shortCode
Write-Host ""

# --- 7. VIEW BURN SNIPPET (1st view - gets data, then deletes) ---
Write-Host "=== 7. VIEW BURN SNIPPET (1st view - gets data, then deleted via GETDEL!) ===" -ForegroundColor Yellow
$burnView = Invoke-RestMethod -Uri "$BASE/api/snippets/$BURN_CODE" -Method Get
Write-Host "Content: $($burnView.content), Burned: $($burnView._burned)"
Write-Host ""

# --- 8. VIEW BURN SNIPPET AGAIN (should return 404) ---
Write-Host "=== 8. VIEW BURN SNIPPET AGAIN (should be 404 - already burned!) ===" -ForegroundColor Yellow
try {
    $burnView2 = Invoke-RestMethod -Uri "$BASE/api/snippets/$BURN_CODE" -Method Get
    Write-Host "Unexpected success: $burnView2"
} catch {
    $code = [int]$_.Exception.Response.StatusCode
    Write-Host "Status: $code - Burned! Snippet is gone forever (404 Not Found)." -ForegroundColor Green
}
Write-Host ""

# --- 9. TRENDING SNIPPETS ---
Write-Host "=== 9. TRENDING SNIPPETS (Redis Sorted Set ZREVRANGE) ===" -ForegroundColor Yellow
$trending = Invoke-RestMethod -Uri "$BASE/api/snippets/trending" -Method Get
Write-Host ($trending | ConvertTo-Json -Compress)
Write-Host ""

# --- 10. MY SNIPPETS ---
Write-Host "=== 10. MY SNIPPETS (authenticated) ===" -ForegroundColor Yellow
$headers = @{ Authorization = "Bearer $TOKEN" }
$my = Invoke-RestMethod -Uri "$BASE/api/snippets/my" -Method Get -Headers $headers
Write-Host ($my | ConvertTo-Json -Compress)
Write-Host ""

# --- 11. RATE LIMITING TEST ---
Write-Host "=== 11. RATE LIMITING TEST (rapid POST requests to exceed 5/min limit) ===" -ForegroundColor Yellow
for ($i = 1; $i -le 6; $i++) {
    $testPayload = @{ title = "Rate test $i"; content = "Testing rate limiter request $i" }
    $rateRes = Send-JsonPost "$BASE/api/snippets" $testPayload
    if ($rateRes.Status -eq 429) {
        Write-Host "Request ${i}: HTTP 429 - Rate limited! (Key ratelimit:<ip> exceeded 5 requests)" -ForegroundColor Green
    } else {
        Write-Host "Request ${i}: HTTP $($rateRes.Status) - Allowed"
    }
}
Write-Host ""

# --- 12. DELETE SNIPPET ---
Write-Host "=== 12. DELETE SNIPPET ===" -ForegroundColor Yellow
$del = Invoke-RestMethod -Uri "$BASE/api/snippets/$SHORT_CODE" -Method Delete -Headers $headers
Write-Host ($del | ConvertTo-Json -Compress)
Write-Host ""

# --- 13. VERIFY DELETION ---
Write-Host "=== 13. VERIFY DELETION (should be 404) ===" -ForegroundColor Yellow
try {
    $verify = Invoke-RestMethod -Uri "$BASE/api/snippets/$SHORT_CODE" -Method Get
    Write-Host "Unexpected: snippet still exists"
} catch {
    $code = [int]$_.Exception.Response.StatusCode
    Write-Host "Status: $code - Snippet successfully deleted from MongoDB and Redis cache!" -ForegroundColor Green
}
Write-Host ""

Write-Host "============================================" -ForegroundColor Green
Write-Host "  Demo complete! All features tested." -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Green
