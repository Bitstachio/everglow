#!/usr/bin/env bash
# Format a file the agent just edited with that package's Prettier.
# Fail-open: never block the agent if Prettier is missing or errors.

set -u

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.file_path // empty')
[[ -n "$file" ]] || exit 0

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
# Cursor usually sends an absolute path; accept repo-relative too.
[[ "$file" = /* ]] || file="$repo_root/$file"
[[ -f "$file" ]] || exit 0

# Only source-like files CI formats. Skip locks, generated clients, and binaries.
case "$file" in
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.css | *.json | *.md | *.mdx | *.yml | *.yaml) ;;
  *) exit 0 ;;
esac

case "$file" in
  */pnpm-lock.yaml | */package-lock.json | */yarn.lock) exit 0 ;;
  */mobile/lib/api/generated/* | */admin/lib/api/generated/* | */api/openapi/openapi.json) exit 0 ;;
esac

prettier=""

case "$file" in
  "$repo_root"/mobile/*) prettier="$repo_root/mobile/node_modules/.bin/prettier" ;;
  "$repo_root"/api/*) prettier="$repo_root/api/node_modules/.bin/prettier" ;;
  "$repo_root"/landing/*) prettier="$repo_root/landing/node_modules/.bin/prettier" ;;
  "$repo_root"/admin/*) prettier="$repo_root/admin/node_modules/.bin/prettier" ;;
  "$repo_root"/functions/image-processor/*)
    prettier="$repo_root/functions/image-processor/node_modules/.bin/prettier"
    ;;
  *) exit 0 ;;
esac

[[ -x "$prettier" ]] || exit 0

"$prettier" --write -- "$file" >/dev/null 2>&1 || true
exit 0
