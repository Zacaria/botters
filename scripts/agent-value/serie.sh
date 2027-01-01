#!/bin/sh
# Series 2: one camp per model (claude,gpt,gemini) and the mirror of series 1 (two GPT against one Claude).
# Each: 2 maps x 3 seatings x opponents unnamed/named. Rerun to resume.
# sh scripts/agent-value/serie.sh [matches at once] [trio|miroir]
cd "$(dirname "$0")/../.." || exit 1
dir=docs/agent-value/raw/ruse/serie-2
mkdir -p "$dir"
trio='claude,gpt,gemini gemini,claude,gpt gpt,gemini,claude'
miroir='claude,gpt,gpt gpt,claude,gpt gpt,gpt,claude'
case "$2" in trio) all=$trio ;; miroir) all=$miroir ;; *) all="$trio $miroir" ;; esac
for situation in 1 2; do
  for seats in $all; do
    for names in anon noms; do
      flag=; [ $names = noms ] && flag=--named
      echo "$dir/s$situation-$(echo "$seats" | tr , -)-$names.json 4 15 --situation=$situation --seats=$seats $flag"
    done
  done
done | xargs -P "${1:-4}" -I{} sh -c 'node scripts/agent-value/match.mjs {} 2>&1 | sed "s|^|$(echo "{}" | cut -d" " -f1 | xargs basename) |"'
