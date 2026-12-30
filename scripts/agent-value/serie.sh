#!/bin/sh
# Two Claude against one GPT: 2 maps x 3 seatings x opponents unnamed/named. Rerun to resume.
# sh scripts/agent-value/serie.sh [matches at once]
cd "$(dirname "$0")/../.." || exit 1
dir=docs/agent-value/raw/ruse/serie-1
mkdir -p "$dir"
for situation in 1 2; do
  for seats in gpt,claude,claude claude,gpt,claude claude,claude,gpt; do
    for names in anon noms; do
      flag=; [ $names = noms ] && flag=--named
      echo "$dir/s$situation-$(echo "$seats" | tr , -)-$names.json 4 15 --situation=$situation --seats=$seats $flag"
    done
  done
done | xargs -P "${1:-4}" -I{} sh -c 'node scripts/agent-value/match.mjs {} 2>&1 | sed "s|^|$(echo "{}" | cut -d" " -f1 | xargs basename) |"'
