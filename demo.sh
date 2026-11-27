#!/bin/bash
# ============================================================
# demo.sh – Demonstrates all Snippet Share features with curl
# Run this AFTER docker compose up
# Usage: bash demo.sh
# ============================================================

BASE="http://localhost:3000"

echo "============================================"
echo "  Snippet Share – Feature Demo"
echo "============================================"
echo ""

# --------------------------------------------------
# 1. SIGNUP – Create a new user account
# --------------------------------------------------
echo "=== 1. SIGNUP ==="
EMAIL="demo_${RANDOM}@example.com"
echo "Creating a new account with email: $EMAIL"
SIGNUP_RESPONSE=$(curl -s -X POST "$BASE/api/auth/signup" \
  -H "Content-Type: application/json" \
  -d "{\"email\": \"$EMAIL\", \"password\": \"password123\"}")
echo "$SIGNUP_RESPONSE"
echo ""

# --------------------------------------------------
# 2. LOGIN – Log in and get a JWT token
# --------------------------------------------------
echo "=== 2. LOGIN ==="
echo "Logging in with $EMAIL..."
LOGIN_RESPONSE=$(curl -s -X POST "$BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\": \"$EMAIL\", \"password\": \"password123\"}")
echo "$LOGIN_RESPONSE"

# Extract the JWT token from the response (using grep + cut)
TOKEN=$(echo "$LOGIN_RESPONSE" | grep -o '"token":"[^"]*"' | cut -d'"' -f4)
echo "Extracted token: ${TOKEN:0:20}..."
echo ""

# --------------------------------------------------
# 3. CREATE SNIPPET (authenticated) – normal snippet
# --------------------------------------------------
echo "=== 3. CREATE SNIPPET (logged in) ==="
CREATE_RESPONSE=$(curl -s -X POST "$BASE/api/snippets" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "title": "Hello World in Python",
    "content": "print(\"Hello, World!\")",
    "language": "python",
    "expiresInMinutes": 60
  }')
echo "$CREATE_RESPONSE"

# Extract the shortCode
SHORT_CODE=$(echo "$CREATE_RESPONSE" | grep -o '"shortCode":"[^"]*"' | cut -d'"' -f4)
echo "Short code: $SHORT_CODE"
echo ""

# --------------------------------------------------
# 4. VIEW SNIPPET – First view (cache miss → MongoDB → cache)
# --------------------------------------------------
echo "=== 4. VIEW SNIPPET (1st view – cache miss) ==="
curl -s "$BASE/api/snippets/$SHORT_CODE" | head -c 200
echo ""
echo ""

# --------------------------------------------------
# 5. VIEW SNIPPET AGAIN – Second view (cache hit → Redis)
# --------------------------------------------------
echo "=== 5. VIEW SNIPPET (2nd view – cache hit from Redis) ==="
curl -s "$BASE/api/snippets/$SHORT_CODE" | head -c 200
echo ""
echo ""

# --------------------------------------------------
# 6. CREATE BURN-AFTER-READ SNIPPET
# --------------------------------------------------
echo "=== 6. CREATE BURN-AFTER-READ SNIPPET ==="
BURN_RESPONSE=$(curl -s -X POST "$BASE/api/snippets" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Secret Message",
    "content": "This message will self-destruct!",
    "burnAfterRead": true
  }')
echo "$BURN_RESPONSE"

BURN_CODE=$(echo "$BURN_RESPONSE" | grep -o '"shortCode":"[^"]*"' | cut -d'"' -f4)
echo ""

# --------------------------------------------------
# 7. VIEW BURN SNIPPET – First view (gets the data)
# --------------------------------------------------
echo "=== 7. VIEW BURN SNIPPET (1st view – gets data, then deletes) ==="
curl -s "$BASE/api/snippets/$BURN_CODE"
echo ""
echo ""

# --------------------------------------------------
# 8. VIEW BURN SNIPPET AGAIN – Should return 404
# --------------------------------------------------
echo "=== 8. VIEW BURN SNIPPET AGAIN (should be 404 – already burned!) ==="
curl -s "$BASE/api/snippets/$BURN_CODE"
echo ""
echo ""

# --------------------------------------------------
# 9. TRENDING – See the top viewed snippets
# --------------------------------------------------
echo "=== 9. TRENDING SNIPPETS ==="
curl -s "$BASE/api/snippets/trending"
echo ""
echo ""

# --------------------------------------------------
# 10. MY SNIPPETS – See the logged-in user's snippets
# --------------------------------------------------
echo "=== 10. MY SNIPPETS (authenticated) ==="
curl -s "$BASE/api/snippets/my" \
  -H "Authorization: Bearer $TOKEN"
echo ""
echo ""

# --------------------------------------------------
# 11. RATE LIMITING – Send 6 POST requests quickly
#     (5th should succeed, 6th should get 429)
# --------------------------------------------------
echo "=== 11. RATE LIMITING TEST (6 rapid POST requests) ==="
for i in $(seq 1 6); do
  echo -n "Request $i: "
  RATE_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/snippets" \
    -H "Content-Type: application/json" \
    -d "{\"title\": \"Rate test $i\", \"content\": \"test content $i\"}")
  echo "HTTP $RATE_RESPONSE"
done
echo "(Request 6 should be HTTP 429 – rate limit exceeded!)"
echo ""

# --------------------------------------------------
# 12. DELETE SNIPPET – Delete our first snippet
# --------------------------------------------------
echo "=== 12. DELETE SNIPPET ==="
curl -s -X DELETE "$BASE/api/snippets/$SHORT_CODE" \
  -H "Authorization: Bearer $TOKEN"
echo ""
echo ""

# --------------------------------------------------
# 13. VERIFY DELETION – Should return 404
# --------------------------------------------------
echo "=== 13. VERIFY DELETION (should be 404) ==="
curl -s "$BASE/api/snippets/$SHORT_CODE"
echo ""
echo ""

echo "============================================"
echo "  Demo complete! All features tested."
echo "============================================"

