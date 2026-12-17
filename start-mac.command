#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org"
  read -p "Press Enter to close"; exit 1
fi
[ -f .env ] || echo "Note: no .env file found in this folder. US prices will be delayed."
(sleep 3; open http://localhost:3000) &
node server.js
echo "The app stopped. If you see an error above, take a screenshot of this window."
read -p "Press Enter to close"
