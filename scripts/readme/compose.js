// README visuals: hero banner + framed feature shots from the captures of scripts/readme/capture.js.
// Usage: node scripts/readme/compose.js   (reads .tmp/readme/raw/, writes docs/img/)
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const RAW = '.tmp/readme/raw/',
  OUT = process.env.OUT || 'docs/img/';
const BG = '#050507',
  INK = '#ececf2',
  PINK = '#ff2e88',
  BLUE = '#5b8cff'; // the game's own colours
const img = (f) => 'data:image/png;base64,' + readFileSync(RAW + f).toString('base64');
const fonts =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;700;800&family=Mona+Sans:wght@400..700&display=swap">';
// Ordered (Bayer 8x8) dither glows, one colour each: body data-glows = [[x, y, radius, strength, [r,g,b]], ...] in 0..1 units.
const dither = `<canvas id="d"></canvas><script>
const c=document.getElementById('d'),W=innerWidth,H=innerHeight,s=3;c.width=W/s;c.height=H/s;c.style.cssText='position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;z-index:0';
const x=c.getContext('2d'),im=x.createImageData(c.width,c.height),B=[0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21];
const G=JSON.parse(document.body.dataset.glows);
for(let j=0;j<c.height;j++)for(let i=0;i<c.width;i++){let best=0,col=null;for(const g of G){const dx=(i/c.width-g[0])/g[2],dy=(j/c.height-g[1])/(g[2]*W/H),v=g[3]*Math.exp(-(dx*dx+dy*dy));if(v>best){best=v;col=g[4]}}
const k=(j*c.width+i)*4;if(col&&best*64>B[(j%8)*8+i%8]){im.data[k]=col[0];im.data[k+1]=col[1];im.data[k+2]=col[2];im.data[k+3]=Math.min(70,22+best*40)}}
x.putImageData(im,0,0);</script>`;
const base = `*{box-sizing:border-box}html,body{margin:0}body{width:100vw;height:100vh;overflow:hidden;position:relative;background:${BG};color:${INK};font-family:'Mona Sans',system-ui,sans-serif}
.win{position:absolute;border-radius:14px;overflow:hidden;background:${BG};border:1px solid rgba(255,255,255,.14);box-shadow:0 40px 90px -20px rgba(0,0,0,.85);z-index:2}
.bar{height:38px;display:flex;align-items:center;gap:8px;padding:0 16px;background:#101016;border-bottom:1px solid rgba(255,255,255,.08)}
.bar i{width:12px;height:12px;border-radius:50%;background:rgba(255,255,255,.2)}.bar span{margin-left:14px;font:500 13px/1 'JetBrains Mono';opacity:.6}
.win img{display:block;width:100%}.card{position:absolute;border-radius:12px;overflow:hidden;background:${BG};border:1px solid rgba(255,255,255,.22);box-shadow:0 30px 80px -6px rgba(0,0,0,.9),0 0 0 6px rgba(5,5,7,.6);z-index:3}.card img{display:block;max-width:none}
.fade{-webkit-mask-image:linear-gradient(#000 72%,transparent 98%);mask-image:linear-gradient(#000 72%,transparent 98%)}
.copy{position:absolute;left:92px;top:170px;width:560px;z-index:4}.eyebrow{font:700 14px/1.4 'JetBrains Mono';letter-spacing:.2em;text-transform:uppercase;color:${PINK}}
h1{font:800 96px/1 'JetBrains Mono';letter-spacing:.06em;margin:26px 0 30px}h1 b{color:${PINK};font-weight:inherit}h1 em{color:${BLUE};font-style:normal}
.tag{font:600 34px/1.2 'Mona Sans';margin:0 0 18px}.sub{font:400 20px/1.5 'Mona Sans';margin:0;opacity:.72;max-width:540px}`;
const page = (body, glows) =>
  `<!doctype html><html><head><meta charset="utf-8">${fonts}<style>${base}</style></head><body data-glows='${JSON.stringify(glows)}'>${dither}${body}</body></html>`;
const URL = 'play.botters.havesomecode.io';
const win = (file, style, cls = '') =>
  `<div class="win ${cls}" style="${style}"><div class="bar"><i></i><i></i><i></i><span>${URL}</span></div><img src="${img(file)}"></div>`;
// Zoomed card on a region (sx, sy, sw, sh in the capture's 1600x900 CSS pixels), drawn w px wide at (left, top).
const zoom = (file, [sx, sy, sw, sh], w, left, top) => {
  const k = w / sw;
  return `<div class="card" style="left:${left}px;top:${top}px;width:${w}px;height:${Math.round(sh * k)}px"><img src="${img(file)}" style="width:${1600 * k}px;margin:${-sy * k}px 0 0 ${-sx * k}px"></div>`;
};
const P = [255, 46, 136],
  L = [91, 140, 255];
const feature = (file, z, glows) => ({
  glows,
  html:
    win(file, 'left:150px;top:70px;width:1300px;height:830px', 'fade') +
    (z ? zoom(file, ...z) : ''),
});
const shots = {
  hero: {
    glows: [
      [0.82, 0.28, 0.36, 0.85, L],
      [0.1, 1, 0.32, 0.7, P],
    ],
    html: `
    <div class="copy"><div class="eyebrow">Real-time strategy · with your AI agent</div><h1><b>BOT</b><em>TERS</em></h1><p class="tag">You set the doctrine.<br>Your agent writes the rules.</p><p class="sub">A 1v1 particle war for planets in your browser. Claude, Codex or ChatGPT plays at your side over MCP.</p></div>
    ${win('battle.png', 'left:720px;top:150px;width:980px;height:589px;transform:perspective(2600px) rotateY(-8deg) rotateX(2deg);transform-origin:left center')}`,
  },
  'feature-doctrine': feature('lobby.png', null, [
    [0.85, 0.15, 0.4, 1, L],
    [0.1, 0.85, 0.35, 0.85, P],
  ]),
  'feature-gambits': feature(
    'agent.png',
    [[0, 602, 400, 86], 720, 800, 600],
    [
      [0.85, 0.2, 0.4, 1, L],
      [0.1, 0.8, 0.35, 0.85, P],
    ],
  ),
  'feature-hand': feature(
    'hand-order.png',
    [[0, 40, 400, 400], 500, 960, 330],
    [
      [0.85, 0.2, 0.4, 1, L],
      [0.1, 0.8, 0.35, 0.85, P],
    ],
  ),
  'feature-editor': feature(
    'editor.png',
    [[0, 462, 400, 238], 580, 880, 450],
    [
      [0.85, 0.2, 0.4, 1, L],
      [0.1, 0.8, 0.35, 0.85, P],
    ],
  ),
};
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
for (const [name, s] of Object.entries(shots)) {
  const p = await browser.newPage({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1.5,
  });
  await p.setContent(page(s.html, s.glows), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: OUT + name + '.png' });
  console.log(OUT + name + '.png');
}
await browser.close();
