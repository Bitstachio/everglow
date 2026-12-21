#!/usr/bin/env bash
# Posts one comment on a pull request, or updates the one that starts with the
# same marker, so later pushes keep it current instead of adding another.
#
# Usage: upsert-pr-comment.sh <body-file>
#   body-file  the comment in Markdown; its first line is the marker, an HTML
#              comment such as <!-- everglow-api-coverage -->
#
# Requires GH_TOKEN, PR_NUMBER and GITHUB_REPOSITORY.
set -euo pipefail

[ "$#" -eq 1 ] || { echo "usage: $0 <body-file>" >&2; exit 2; }
body_file="$1"
marker="$(head -n 1 "$body_file")"
[[ "$marker" == "<!-- "*" -->" ]] || { echo "the first line of $body_file is not a marker" >&2; exit 1; }

# Only our own: anyone can write a comment that starts with the marker.
existing_id="$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" --paginate \
  --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .id" | head -n 1)"

if [ -n "$existing_id" ]; then
  gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$existing_id" -F body=@"$body_file" >/dev/null
  echo "updated comment $existing_id"
else
  gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" -F body=@"$body_file" >/dev/null
  echo "created the comment"
fi
