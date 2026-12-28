// Film of one three-camp arena match (film.html draws it), 1920×1080 at 30 fps, French captions. Needs /usr/bin/chromium and ffmpeg.
// node scripts/agent-value/film.mjs [seed] [roll] [units] [out.mp4]     STILLS=10,45.5 writes those seconds as JPEGs beside out instead
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { createMatch, applyInput, step, hash } from '../../sim.js'

const [seed = '18986', roll = '7984', units = '300', out = 'trois-camps.mp4'] = process.argv.slice(2)
const match = { seed: +seed, roll: +roll, units: +units }, FPS = 30
const files = { '/': ['film.html', 'text/html; charset=utf-8'], '/sim.js': ['../../sim.js', 'text/javascript'], '/pool.json': ['../../docs/agent-value/raw/arene/base.tensor.json', 'application/json'] }
const server = createServer(async (req, res) => {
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
  const info = await page.evaluate(m => window.prepare(m), match)
  assert.equal(info.hash, nodeHash(await readFile(new URL(files['/pool.json'][0], import.meta.url), 'utf8')), 'the browser did not play the same match as Node')
  const frame = async n => Buffer.from(await page.evaluate(n => window.frame(n), n), 'base64')
  console.log([...info.events, info.sentence].join('\n'))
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
  console.log(`match ${seed}/${roll}/${units}: hash ${info.hash}, winner camp ${info.winner} (${info.reason}), ranks ${info.ranks}, turning point ${info.turn} s`)
} finally {
  ffmpeg?.kill()
  await browser?.close()
  server.close()
}

// the same match played by Node: the film must show what the simulation says
function nodeHash(json) {
  const pool = JSON.parse(json).pool
  const s = createMatch(match.seed, { planets: 17, arena: { sides: 3, units: match.units, seconds: 180, counter: 1.5, late: true, roll: match.roll, breed: [0, 1, 2] } })
  ;['base6', 'base2', 'pincer'].forEach((n, k) => assert(applyInput(s, k, { gambits: pool.find(b => b.name === n).gambits }).ok))
  while (!s.ended) step(s)
  return hash(s)
}
