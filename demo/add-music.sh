#!/usr/bin/env bash
set -euo pipefail

MUSIC="${1:-$(dirname "$0")/music.mp3}"
VIDEO_IN="$(dirname "$0")/nostrspace-demo-silent.mp4"
VIDEO_OUT="$(dirname "$0")/nostrspace-demo.mp4"

if [ ! -f "$MUSIC" ]; then
  echo "Usage: $0 /path/to/udio-song.mp3"
  echo "Download your track from https://www.udio.com/songs/s4yDHprpgcWfxLk9H2YF2N and pass its path."
  exit 1
fi

ffmpeg -y -i "$VIDEO_IN" -i "$MUSIC" \
  -map 0:v:0 -map 1:a:0 \
  -c:v copy -c:a aac -b:a 192k \
  -af "afade=t=in:st=0:d=0.25,afade=t=out:st=32.1:d=0.7" \
  -shortest -movflags +faststart \
  "$VIDEO_OUT"

echo "Done! Final propaganda demo with music: $VIDEO_OUT"
