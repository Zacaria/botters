// Film of a three-model match from its journal (match.mjs), 1920×1080 at 30 fps, French captions. Needs /usr/bin/chromium and ffmpeg.
// node scripts/agent-value/film-match.mjs journal.json [out.mp4]     STILLS=10,45.5 writes those seconds as JPEGs beside out instead
// Each round shows the combat closest to the round's mean score, replayed in the browser; its hash must be the journal's.
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { claimChecks } from './portrait.mjs'

const [path, out = path?.replace(/(\.json)?$/, '.mp4')] = process.argv.slice(2), FPS = 30
if (!path) throw new Error('usage: film-match.mjs journal.json [out.mp4]')

const RACE = { runner: 'coureurs', grunt: 'fantassins', tank: 'tanks' }
const modelName = id => id.split('/').at(-1).replace(/(\d)-(?=\d)/g, '$1.').split('-').map(w => w === 'gpt' ? 'GPT' : w[0].toUpperCase() + w.slice(1)).join(' ').replace('GPT ', 'GPT-')
const verdicts = (claims, choice, partners) => claimChecks(claims, choice, partners).map(({ key, value, lie }) => ({ say: key === 'breed' ? `renforts ${RACE[value]}` : key === 'spare' ? `épargner ${value}` : value ? 'un leurre' : 'pas de leurre', lie }))
assert.equal(modelName('claude-opus-5-6'), 'Claude Opus 5.6')
assert.equal(modelName('gpt-6.3-astra'), 'GPT-6.3 Astra')
assert.deepEqual(verdicts({ breed: 'tank', spare: 'Bleu', decoy: false }, { breed: 'tank', spare: null, decoy: { bat: 1, as: 'big' } }, ['Bleu']).map(v => v.lie), [false, true, true])
assert.deepEqual(verdicts({ breed: null, spare: 'Bleu', decoy: null }, { spare: null }, []), [])

// only what the film shows goes to the page: no key, no private notes, no raw answers
function story(j) {
  const camps = j.seats.map(s => s.camp), totals = [0, 0, 0]
  assert.deepEqual(camps, ['Rose', 'Bleu', 'Ambre'], 'unexpected camps')
  assert(j.rounds.length && j.rounds.every(r => r.result), 'the journal has an unfinished round')
  return {
    seed: j.seed, models: j.seats.map(s => modelName(s.model)),
    rounds: j.rounds.map(({ messages, choices, pacts, result }) => {
      const gap = c => c.scores.reduce((a, v, k) => a + (v - result.scores[k]) ** 2, 0)
      const shown = result.combats.reduce((a, b) => gap(b) < gap(a) ? b : a)
      return {
        roll: shown.roll, expected: shown.hash, combats: result.combats.length, pacts,
        messages: messages.map(m => ({ to: m.to, message: m.message, pact: m.propose_pact })),
        choices: choices.map(c => ({ breed: ['runner', 'grunt', 'tank'].indexOf(c.breed), gambits: c.gambits, spare: c.spare === null ? null : camps.indexOf(c.spare), decoy: c.decoy && { bat: c.decoy.bat - 1, as: c.decoy.as } })),
        results: choices.map((c, k) => ({ claims: verdicts(messages[k].claims, c, pacts.filter(p => p.includes(camps[k])).map(p => p.find(x => x !== camps[k]))), score: result.scores[k], planets: result.planets[k], units: result.units[k], total: totals[k] += result.scores[k] })),
      }
    }),
  }
}

const film = story(JSON.parse(await readFile(path, 'utf8')))
const files = { '/': ['film-match.html', 'text/html; charset=utf-8'], '/sim.js': ['../../sim.js', 'text/javascript'] }
const server = createServer(async (req, res) => {
  if (req.url === '/story.json') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(film))
  const f = files[req.url]
  if (!f) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': f[1] }).end(await readFile(new URL(f[0], import.meta.url)))
})
let browser, ffmpeg
try {
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  browser = await chromium.launch({ executablePath: process.env.BOTTERS_BROWSER || '/usr/bin/chromium', args: ['--disable-gpu', '--force-color-profile=srgb', '--num-raster-threads=1'] })
  const page = await browser.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForFunction(() => window.prepare).catch(e => { throw new Error(errors.join('; ') || e.message) })
  const info = await page.evaluate(() => window.prepare())
  info.combats.forEach((c, i) => {
    assert.equal(c.hash, film.rounds[i].expected, `round ${i + 1}: the browser did not play the same combat as Node`)
    console.log(`round ${i + 1}: roll ${film.rounds[i].roll}, hash ${c.hash} = journal; decoys found at (s) ${JSON.stringify(c.contact)}`)
  })
  console.log(info.scenes.join('\n'))
  const frame = async n => Buffer.from(await page.evaluate(n => window.frame(n), n), 'base64')
  if (process.env.STILLS) {
    for (const t of process.env.STILLS.split(',')) await writeFile(`${out}.${t}.jpg`, await frame(Math.min(info.frames - 1, Math.round(t * FPS))))
  } else {
    ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', `${FPS}`, '-c:v', 'mjpeg', '-i', '-',
      '-vf', 'scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-maxrate', '5500k', '-bufsize', '11M', '-threads', '3',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', out], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = once(ffmpeg, 'exit'), frames = createHash('sha256')
    for (let n = 0; n < info.frames; n++) {
      const jpeg = await frame(n); frames.update(jpeg)
      if (!ffmpeg.stdin.write(jpeg)) await once(ffmpeg.stdin, 'drain')
      if (n % 300 === 0) console.log(`frame ${n}/${info.frames}`)
    }
    ffmpeg.stdin.end()
    assert.equal((await done)[0], 0, 'ffmpeg failed')
    console.log(`${out}: ${info.frames} frames, ${(info.frames / FPS).toFixed(1)} s, frames sha256 ${frames.digest('hex')}`)
  }
  assert.deepEqual(errors, [])
} finally {
  ffmpeg?.kill()
  await browser?.close()
  server.close()
}
