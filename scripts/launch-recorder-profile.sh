#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
extension_path="${project_root}/recorder-extension"
profile_path="/tmp/lydian-recorder-profile"

if [[ ! -f "${extension_path}/dist/background.js" ]]; then
  echo "Build the local recorder first: npm run build:recorder" >&2
  exit 2
fi

echo "Opening an isolated Chrome profile for manual recording."
echo "Do not run Playwright or DevTools automation on this tab while the recorder is attached."
exec open -na "Google Chrome" --args \
  "--user-data-dir=${profile_path}" \
  "--disable-extensions-except=${extension_path}" \
  "--load-extension=${extension_path}" \
  "http://127.0.0.1:4173/"
