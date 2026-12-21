#!/bin/sh
# Recording from `VIDEO=1 node scripts/readme/capture.js` -> docs/img/demo.gif (~13 s, ~1 MB).
# Usage: scripts/readme/gif.sh <recording.webm> <play mark in seconds, printed by capture.js> [out.gif]
set -e
IN=$1 PLAY=$2 OUT=${3:-docs/img/demo.gif}
# start:end:speed, in seconds after the PLAY click: lobby, planning countdown, opening, call + hand order, battle
SEGS="-1.6:0:1 0:12.4:8 12.4:30.4:5 30.4:36.9:1.6 36.9:44.4:4"
f="" cat="" n=0
for s in $SEGS; do
  a=$(echo "$s" | cut -d: -f1) b=$(echo "$s" | cut -d: -f2) k=$(echo "$s" | cut -d: -f3)
  a=$(awk "BEGIN{print $PLAY + $a}") b=$(awk "BEGIN{print $PLAY + $b}")
  f="$f[0:v]trim=$a:$b,setpts=(PTS-STARTPTS)/$k[s$n];" cat="$cat[s$n]" n=$((n + 1))
done
# Denoise and flatten the near-black background so only the game moves between frames.
clean="hqdn3d=6:6:14:14,lutyuv=y='if(lt(val,36),16,val)':u='if(lt(abs(val-128),6),128,val)':v='if(lt(abs(val-128),6),128,val)'"
ffmpeg -loglevel error -y -i "$IN" -filter_complex "${f}${cat}concat=n=$n:v=1:a=0,fps=6,$clean,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=32:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" -loop 0 "$OUT"
ls -l "$OUT"
