#!/usr/bin/env bash
# Script chỉ đọc: kiểm tra toàn bộ port TCP đang mở, tiến trình giữ 80/443 và tìm port trống nội bộ.
set -euo pipefail

echo "=== Reverse proxy on 80/443 ==="
ss -tlpn 2>/dev/null | grep -E ':(80|443)\s' || echo "No listener on 80/443"

echo "=== Unique TCP listening ports ==="
ss -tlpn 2>/dev/null | awk 'NR>1 {print $4}' | sed 's/.*://' | sort -nu | tr '\n' ' '; echo ""

echo "=== Suggested free local port (8100-8999) ==="
for p in $(seq 8100 8999); do
  if ! ss -tlpn 2>/dev/null | grep -qE ":${p}\s"; then
    echo "127.0.0.1:${p}"
    break
  fi
done
