// Plays arena jobs with the C port of sim.js (sim.c, compiled on first use, needs gcc and AVX-512). Same jobs and results as ../arena.mjs run(), about 10× faster.
// job = { seed, planets?, seconds?, arena?: sim.js createMatch options.arena, sides: [{ gambits, breed? }, { gambits, breed? }] }
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { ACTIONS, CONDITIONS, ROLES, TPS, applyInput, checkGambits, count, createMatch, hash, owned, step } from '../../../sim.js'

const at = p => fileURLToPath(new URL(p, import.meta.url)), SRC = at('sim.c'), BIN = at('.build/sim')
const COND = [...Object.keys(CONDITIONS), 'planet'], ACT = Object.keys(ACTIONS), role = b => typeof b === 'string' ? ROLES.findIndex(r => r.name === b) : b ?? -1
const breeds = job => job.sides.map((s, k) => role(s.breed ?? job.arena?.breed?.[k]))

export function build() {
  if (existsSync(BIN) && statSync(BIN).mtimeMs >= statSync(SRC).mtimeMs) return
  mkdirSync(at('.build'), { recursive: true })
  execFileSync('gcc', ['-O3', '-march=native', '-ffp-contract=off', '-fno-fast-math', '-o', `${BIN}.${process.pid}`, SRC, '-lm'], { stdio: 'inherit' })
  renameSync(`${BIN}.${process.pid}`, BIN)
}
function line(id, job) {
  if (job.sides.length !== 2 || job.arena?.sides > 2 || job.arena?.units != null) throw new Error('native simulator supports exactly two camps with default units')
  const a = job.arena ?? {}, list = side => {
    const error = checkGambits(side.gambits); if (error) throw new Error(error)
    const on = side.gambits.filter(r => r.on !== false)
    return [on.length, ...on.flatMap(r => [COND.indexOf(r.if), ACT.indexOf(r.then), r.p ?? CONDITIONS[r.if].p])]
  }
  return [id, job.seed, job.planets ?? 17, job.seconds ?? 180, a.roll ?? -1, ...breeds(job), a.counter ?? 1, a.capture ?? 0, a.big ?? 0, a.shield ?? 1, +!!a.late, ...list(job.sides[0]), ...list(job.sides[1])].join(' ') + '\n'
}
// run(jobs) → results in job order; stops feeding when stop() turns true (unplayed jobs stay undefined)
export async function run(jobs, threads = +process.env.THREADS || 8, stop = () => false) {
  jobs.forEach((job, i) => line(i, job))
  build()
  const out = new Array(jobs.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, () => new Promise((ok, ko) => {
    const child = spawn(BIN, { stdio: ['pipe', 'pipe', 'inherit'] }); let busy = false
    const feed = () => { if (next < jobs.length && !stop()) { busy = true; const i = next++; child.stdin.write(line(i, jobs[i])) } else { busy = false; child.stdin.end() } }
    child.on('error', ko); child.on('close', code => busy || code ? ko(new Error(`sim exited with ${code}`)) : ok())
    createInterface({ input: child.stdout }).on('line', l => {
      const [i, w, reason, tick, ua, ub, pa, pb, h] = l.split(' ')
      out[i] = { seed: jobs[i].seed, winner: +w < 0 ? null : +w, reason, t: tick / TPS, units: [+ua, +ub], planets: [+pa, +pb], hash: +h }; feed()
    })
    feed()
  })))
  return out
}
export function playJs(job) { // the same job on sim.js itself
  const b = breeds(job).map(v => v < 0 ? null : v), s = createMatch(job.seed, { planets: job.planets ?? 17, arena: { seconds: 180, ...job.arena, ...(job.seconds && { seconds: job.seconds }), breed: b } })
  job.sides.forEach((side, k) => { const r = applyInput(s, k, { gambits: side.gambits }); if (!r.ok) throw new Error(r.error) })
  while (!s.ended) step(s)
  return { seed: job.seed, winner: s.ended.winner, reason: s.ended.reason, t: s.tick / TPS, units: count(s), planets: owned(s), hash: hash(s) }
}
