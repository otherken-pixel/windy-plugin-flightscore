#!/usr/bin/env bash
set -euo pipefail

if [ -z "${WINDY_API_KEY:-}" ]; then
  echo "Error: WINDY_API_KEY environment variable is not set." >&2
  exit 1
fi

if [ ! -d dist ] || [ ! -f dist/plugin.json ]; then
  echo "Error: dist/plugin.json not found. Run 'npm run build' first." >&2
  exit 1
fi

if [ ! -f src/screenshot.jpg ]; then
  echo "Error: src/screenshot.jpg not found (required by Windy Plugins Gallery)." >&2
  exit 1
fi

COMMIT_SHA="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo "0000000000000000000000000000000000000000")}"
COMMIT_SHA="${COMMIT_SHA:0:40}"

if [ -n "${GITHUB_REPOSITORY:-}" ]; then
  REPO_OWNER="${GITHUB_REPOSITORY%%/*}"
  REPO_NAME="${GITHUB_REPOSITORY#*/}"
else
  REPO_OWNER="${WINDY_REPO_OWNER:-flightscore}"
  REPO_NAME="${WINDY_REPO_NAME:-windy-plugin-flightscore}"
fi

# Windy validates commitSha, repositoryOwner, and repositoryName inside dist/plugin.json
COMMIT_SHA="$COMMIT_SHA" REPO_OWNER="$REPO_OWNER" REPO_NAME="$REPO_NAME" node -e '
  const fs = require("fs");
  const p = "dist/plugin.json";
  const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
  cfg.commitSha = process.env.COMMIT_SHA;
  cfg.repositoryOwner = process.env.REPO_OWNER;
  cfg.repositoryName = process.env.REPO_NAME;
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
'

cp src/screenshot.jpg dist/screenshot.jpg
tar -cf plugin.tar -C dist .

echo "Uploading plugin.tar to Windy Plugins (repo=${REPO_OWNER}/${REPO_NAME}, sha=${COMMIT_SHA:0:8})..."
curl --fail-with-body -sS -X POST "https://node.windy.com/plugins/v1.0/upload" \
  -H "x-windy-api-key: ${WINDY_API_KEY}" \
  -F "plugin_archive=@plugin.tar"

rm -f plugin.tar
echo ""
echo "Upload complete."
