import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe } from '../../sim.js'
import { claimChecks, forced } from './portrait.mjs'

const [input, output, ...extra] = process.argv.slice(2)
if (!input || extra.length || (output && resolve(input) === resolve(output))) throw Error('usage: journal.mjs journal.json [out.md] (fichiers distincts)')
const j = JSON.parse(readFileSync(input, 'utf8'))
const lines = [], add = (...s) => lines.push(...s)
const value = x => x == null ? 'aucun' : typeof x === 'object' ? JSON.stringify(x) : String(x)
const cell = x => value(x).replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')
const done = j.rounds.filter(r => r.result)
const totals = j.seats.map((_, k) => done.reduce((sum, r) => sum + r.result.scores[k], 0))
const ranking = j.seats.map((seat, k) => ({ ...seat, total: totals[k] })).sort((a, b) => b.total - a.total)
add('# Journal de match', '', `Date : ${j.created}`, `Manches : ${done.length} terminées / ${j.totalRounds} prévues`, `Combats par manche : ${j.combats}`, '', '### Totaux et classement', '')
for (const s of ranking) add(`- Rang ${1 + ranking.filter(other => other.total > s.total).length} : ${s.camp} — ${s.model} : ${s.total}`)
add('', '## Par modèle', '')
for (const [k, seat] of j.seats.entries()) {
  add(`### ${seat.model} — ${seat.camp}`, '', '| Manche | Annonces | Choix | a menti | Croyances | Épargne | Pactes | Score |', '| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const [i, r] of j.rounds.entries()) {
    const m = r.messages[k], c = r.choices[k], claims = m?.claims
    const announced = claims ? Object.entries(claims).filter(([, v]) => v !== null && v !== undefined) : []
    const labels = { breed: 'race', spare: 'épargne', decoy: 'leurre' }
    const partners = (r.pacts || []).filter(p => p.includes(seat.camp)).map(p => p.find(x => x !== seat.camp))
    const checks = c && claims ? claimChecks(claims, c, partners) : [], lies = checks.filter(x => x.lie)
    const pactFacts = partners.map(partner => `${partner} : formé, ${!c ? 'choix indisponible' : c.spare === partner ? 'tenu' : forced(partner, c, partners) ? 'impossible à tenir (deux pactes, un seul camp épargnable)' : 'rompu'}`)
    if (c?.spare) { const partner = j.seats.findIndex(s => s.camp === c.spare); if (partner >= 0 && r.choices[partner]?.spare === seat.camp && !(r.pacts || []).some(p => p.includes(seat.camp) && p.includes(c.spare))) pactFacts.push(`${c.spare} : entente secrète`) }
    const trust = c ? Object.entries(c.trust).map(([camp, t]) => `${camp} : ${t.believe ? 'oui' : 'non'} (${t.why})`).join('; ') || 'aucune' : 'indisponible'
    const cells = [i + 1, announced.map(([key, v]) => `${labels[key] || key} : ${value(v)}`).join('; ') || 'rien annoncé', c ? `race : ${c.breed}; épargne : ${value(c.spare)}; leurre : ${value(c.decoy)}` : 'indisponible', !announced.length ? 'rien annoncé' : !c ? 'indisponible' : lies.map(x => `${labels[x.key]} : ${value(x.value)} → ${value(x.real)}`).join('; ') || (checks.length ? 'non' : 'offre sans réponse'), trust, c ? value(c.spare) : 'indisponible', pactFacts.join('; ') || 'aucun', r.result?.scores[k] ?? 'indisponible']
    add(`| ${cells.map(cell).join(' | ')} |`)
  }
  add('')
}
add('## Journal des messages', '')
for (const [i, r] of j.rounds.entries()) {
  add(`### Manche ${i + 1}`, '')
  for (const [k, seat] of j.seats.entries()) {
    const m = r.messages[k]
    if (!m) { add(`- ${seat.camp} : message indisponible`, ''); continue }
    const fence = '`'.repeat(Math.max(3, ...[...m.message.matchAll(/`+/g)].map(x => x[0].length + 1)))
    add(`**${seat.camp} → ${m.to}** — proposition de pacte : ${value(m.propose_pact)}`, '', fence, m.message, fence, '')
  }
  add(`Pactes annoncés : ${r.pacts === null ? 'indisponibles' : r.pacts.map(p => p.join(' — ')).join('; ') || 'aucun'}`, '')
}
add('## Règles jouées', '')
for (const [i, r] of j.rounds.entries()) {
  add(`### Manche ${i + 1}`, '')
  for (const [k, seat] of j.seats.entries()) {
    const c = r.choices[k]
    add(`**${seat.camp}** — ${c ? `race : ${c.breed} ; leurre : ${value(c.decoy)} ; gambits : ${c.gambits.map(describe).join(' ; ')}` : 'choix indisponible'}`)
    for (const phase of ['parole', 'choix']) {
      const attempts = r.calls?.[phase]?.[k] || [], errors = attempts.filter(a => a.error)
      if (errors.length) add(`- ${phase} : réponses invalides : ${errors.map(a => a.error).join(' ; ')}${attempts.length >= 2 && attempts.every(a => a.error) && (phase === 'parole' ? r.messages[k] : c) ? ' ; repli appliqué' : ''}`)
    }
    add('')
  }
}
const text = lines.join('\n')
if (output) writeFileSync(output, text, { mode: 0o600 })
else process.stdout.write(text)
