#!/bin/bash
# Local preview server. Binds to 127.0.0.1 only.
cd "$(dirname "$0")"
PORT="${1:-8765}"
echo "Flyer Maker"
echo "Open http://127.0.0.1:${PORT}/"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
