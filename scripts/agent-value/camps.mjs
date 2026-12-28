// Three camps, arena rules A+B: how much does the hidden starting placement decide, for each army size? (docs/agent-value/trois-camps-2026-12.md)
// node scripts/agent-value/camps.mjs play <units> [maps]   six trios of lists x maps x 3 seatings x 2 placements
// node scripts/agent-value/camps.mjs report                tables from docs/agent-value/raw/camps/<units>.json
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { run } from './arena.mjs'
import { rollOf } from './arene.mjs'

const DIR = fileURLToPath(new URL('../../docs/agent-value/raw/camps/', import.meta.url)), SIZES = [1200, 300, 60, 12]
const pool = JSON.parse(readFileSync(new URL('../../docs/agent-value/raw/arene/base.tensor.json', import.meta.url), 'utf8')).pool
const BREEDS = ['runner', 'grunt', 'tank'], TRIOS = [['base5', 'base2', 'blob'], ['base6', 'base1', 'pincer'], ['base4', 'blob', 'flanker'], ['base2', 'base6', 'base1'], ['pincer', 'base5', 'base4'], ['flanker', 'pincer', 'base6']]
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1)

async function play(units, maps) {
  const games = []
  for (let map = 0; map < maps; map++) for (let trio = 0; trio < TRIOS.length; trio++) for (const seats of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) for (const draw of [0, 1]) games.push({ seed: rollOf('map', map), trio, seats, draw })
  const t0 = Date.now(), res = await run(games.map(g => ({
    seed: g.seed, seconds: 180, arena: { counter: 1.5, late: true, units, roll: rollOf([g.seed, g.trio, g.seats], g.draw) },
    sides: g.seats.map(k => ({ breed: BREEDS[k], gambits: pool.find(b => b.name === TRIOS[g.trio][k]).gambits })),
  })))
  mkdirSync(DIR, { recursive: true })
  writeFileSync(`${DIR}${units}.json`, JSON.stringify({ units, trios: TRIOS, wall: Math.round((Date.now() - t0) / 1000), games: games.map((g, i) => ({ ...g, winner: res[i].winner, ranks: res[i].ranks, reason: res[i].reason, t: res[i].t, units: res[i].units, planets: res[i].planets, hash: res[i].hash })) }) + '\n')
  console.log(units, games.length, 'matches', Math.round((Date.now() - t0) / 1000), 's')
}
export function luck(games) { // games come in pairs that differ only by the placement
  const list = g => g.winner === null ? null : g.seats[g.winner], pairs = [], order = []
  for (let i = 0; i < games.length; i += 2) { const [a, b] = [games[i], games[i + 1]]; pairs.push(+(list(a) !== null && list(a) === list(b))); order.push(+(String(a.ranks) === String(b.ranks))) }
  // what the same rate would be if a trio's overall win shares were all there is to know: map and seat bring nothing
  const blind = mean([...new Set(games.map(g => g.trio))].map(t => { const w = games.filter(g => g.trio === t).map(list); return [0, 1, 2].reduce((s, k) => s + mean(w.map(x => +(x === k))) ** 2, 0) }))
  return { sameWinner: mean(pairs), sameOrder: mean(order), blind, margin: 2 * Math.sqrt(mean(pairs) * (1 - mean(pairs)) / pairs.length), draws: mean(games.map(g => +(g.winner === null))), seats: [0, 1, 2].map(k => mean(games.map(g => +(g.winner === k)))), races: [0, 1, 2].map(k => mean(games.map(g => +(list(g) === k)))), out: mean(games.map(g => +g.units.some((n, k) => !n && !g.planets[k]))), end: mean(games.flatMap(g => g.units)) }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [step, units, maps] = process.argv.slice(2)
  if (step === 'play') await play(+units, +maps || 10)
  else for (const u of SIZES) if (existsSync(`${DIR}${u}.json`)) {
    const data = JSON.parse(readFileSync(`${DIR}${u}.json`, 'utf8')), r = luck(data.games), f = x => Array.isArray(x) ? x.map(f).join('/') : x.toFixed(2)
    console.log(`${u} units, ${data.games.length} matches, ${data.wall} s: ${Object.entries(r).map(([k, x]) => `${k} ${f(x)}`).join(', ')}`)
  }
}
