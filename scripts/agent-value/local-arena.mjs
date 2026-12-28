// Local A+B arena: the caller keeps rollSeed private from the player/model.
import { createHmac, randomBytes } from 'node:crypto'
import { checkGambits, ROLES } from '../../sim.js'
import { run } from './native/native.mjs'

// Top-ranked by mean matchup in renforts.tensor.json (arene.mjs analyse).
export const CHAMPION = Object.freeze({ name: 'base6+grunt', breed: 'grunt', gambits: Object.freeze([
  Object.freeze({ if: 'weaker_enemy_near', then: 'go', p: 1.5 }),
  Object.freeze({ if: 'weaker_enemy_near', then: 'flank', p: 3 }),
  Object.freeze({ if: 'planet_attacked', then: 'split', p: 250 }),
  Object.freeze({ if: 'free_planet', then: 'go', p: 2000 }),
  Object.freeze({ if: 'enemy_planet', then: 'go' }),
  Object.freeze({ if: 'always', then: 'hold' }),
]) })

export function createArena({ mapSeed, rollSeed = randomBytes(32) }) {
  if (!Number.isInteger(mapSeed) || mapSeed < 1 || mapSeed > 0xffffffff) throw new Error('mapSeed must be an integer from 1 to 4294967295')
  if (!(typeof rollSeed === 'string' && rollSeed.length || Buffer.isBuffer(rollSeed) && rollSeed.length)) throw new Error('rollSeed must be a nonempty string or Buffer')
  const key = Buffer.from(rollSeed), rounds = [], seen = new Set(); let next = 0, busy = false
  return {
    async playRound(choice) {
      if (busy) throw new Error('round already running')
      if (rounds.length === 3) throw new Error('three rounds already played')
      if (!ROLES.some(r => r.name === choice?.breed)) throw new Error('breed must be runner, grunt or tank')
      const error = checkGambits(choice.gambits); if (error) throw new Error(error)
      const player = structuredClone({ breed: choice.breed, gambits: choice.gambits }), used = new Set(seen); let index = next
      const jobs = Array.from({ length: 9 }, () => {
        let roll
        do { roll = createHmac('sha256', key).update(String(index++)).digest().readUInt32BE(0) || 1 } while (used.has(roll))
        used.add(roll)
        return { seed: mapSeed, seconds: 180, arena: { counter: 1.5, late: true, roll }, sides: [player, CHAMPION] }
      })
      busy = true
      try {
        const fights = await run(jobs), wins = fights.filter(f => f.winner === 0).length, losses = fights.filter(f => f.winner === 1).length, draws = fights.length - wins - losses
        const majority = wins >= 5 ? 'win' : losses >= 5 ? 'loss' : 'draw'
        rounds.push(majority); next = index; for (const roll of used) seen.add(roll)
        const result = { round: rounds.length, wins, draws, losses, majority }
        if (rounds.length === 3) result.match = rounds.filter(r => r === 'win').length >= 2 ? 'win' : rounds.filter(r => r === 'loss').length >= 2 ? 'loss' : 'draw'
        return result
      } finally { busy = false }
    },
  }
}
