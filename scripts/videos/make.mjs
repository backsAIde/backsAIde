// 9.1.19 (owner): writes one HyperFrames project per help video from the screenshots of capture.mjs.
//   node scripts/videos/make.mjs <shots-dir> <out-dir>
// Each video: a short title, then one scene per step: the real screen, the camera moves to the element in question,
// the pointer goes there and presses it, a caption says what to do. Silent (the videos play muted on the page).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [SHOTS, OUT] = process.argv.slice(2);
if (!SHOTS || !OUT) throw new Error('usage: node scripts/videos/make.mjs <shots-dir> <out-dir>');
const { shots } = JSON.parse(readFileSync(join(SHOTS, 'shots.json'), 'utf8'));
const W = 1280;
const H = 720;
const SCENE = 3.1;
const INTRO = 1.5;

/** Boxes the capture could not measure (CSS pixels in 1280 x 720). */
const EXTRA = {
  'e6-angemeldet': { button: { x: 455, y: 461, w: 157, h: 32 } },
  'b1-cockpit': { area: { x: 16, y: 328, w: 420, h: 250 } },
};

export const VIDEOS = {
  'erste-anmeldung': {
    title: 'Erste Anmeldung',
    scenes: [
      ['e1-anfrage', 'send', 'Name eintragen, Anfrage senden.'],
      ['e2-angenommen', 'pick', 'Angenommen? Einladung abholen.'],
      ['e3-zugang', 'make', 'Zugang einrichten.'],
      ['e4-willkommen', 'load', 'Noch keine App? Erst laden.'],
      ['e4-willkommen', 'open', 'Dann „In der App öffnen“.'],
      ['e6-angemeldet', 'button', 'Zwei-Faktor einrichten. Fertig!'],
    ],
  },
  'geraet-verbinden': {
    title: 'Gerät verbinden',
    scenes: [
      ['g1-start', 'help', 'Oben auf „Erste Schritte“.'],
      ['g2-schritte', 'app', '„Dorthin“ führt zum richtigen Ort.'],
      ['g3-verbinden', 'other', 'Gerät wählen, Code erzeugen.'],
      ['g4-code', 'code', 'Der Code gilt kurz und einmal.'],
      ['g5-neues-geraet', 'go', 'Am neuen Gerät: verbinden.'],
    ],
  },
  'agent-einschalten': {
    title: 'Agent einschalten',
    scenes: [
      ['a1-start', 'btn', 'Oben auf „Agent“ tippen.'],
      ['a2-cockpit', 'look', 'Die Oberfläche wählen.'],
      ['a3-rot', 'look', 'Agentic OS: alles in Rot.', 1.0],
      ['a4-frage', 'send', 'Aufgabe schreiben, senden.'],
      ['a5-antwort', 'answer', 'Der Agent erledigt es.'],
    ],
  },
  'morgen-briefing': {
    title: 'Morgen-Briefing',
    scenes: [
      ['b1-cockpit', 'area', 'Im Cockpit: das Briefing von heute.', 1.6],
      ['b1-cockpit', 'make', '„Briefing erstellen“: Claude schreibt es.'],
      ['b2-briefing', 'todo', 'Termine und Aufgaben auf einen Blick.'],
      ['b2-briefing', 'focus', 'Und was zuerst dran ist.'],
    ],
  },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Camera: scale and offset that bring the box near the middle (a little above, the caption sits low). */
function camera(box, force) {
  const s = force ?? Math.max(1, Math.min(1.75, (0.86 * W) / box.w, (0.4 * H) / box.h));
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const x = Math.min(0, Math.max(W - W * s, W / 2 - cx * s));
  const y = Math.min(0, Math.max(H - H * s, H * 0.42 - cy * s));
  return { s: +s.toFixed(3), x: Math.round(x), y: Math.round(y), cx, cy };
}

function sceneHtml(id, img, box, caption, force, first) {
  const c = camera(box, force);
  const words = caption.split(' ');
  // The pointer starts low right of the target (or where the frame is open) and comes in on a long tail.
  const from = { x: Math.min(W - 40, c.cx + 220), y: Math.min(H - 60, c.cy + 160) };
  return `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; background: #100F0F; }
    #${id}-cam { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; transform-origin: 0 0; }
    #${id}-cam img { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; }
    #${id}-mark { position: absolute; left: ${box.x - 6}px; top: ${box.y - 6}px; width: ${box.w + 12}px; height: ${box.h + 12}px; border-radius: 12px; border: 3px solid #E0303F; box-shadow: 0 0 0 2400px rgba(16, 15, 15, 0.38), 0 0 24px rgba(224, 48, 63, 0.55); opacity: 0; }
    #${id}-ptr { position: absolute; left: 0; top: 0; width: 34px; height: 34px; transform-origin: 3px 2px; filter: drop-shadow(0 3px 6px rgba(0,0,0,0.45)); }
    #${id}-cap { position: absolute; left: 50%; bottom: 84px; transform: translateX(-50%); max-width: 1000px; padding: 14px 30px 16px; border-radius: 999px; background: rgba(16, 15, 15, 0.86); box-shadow: 0 10px 40px rgba(0,0,0,0.35); color: #FFFCF0; font-family: Inter, sans-serif; font-weight: 700; font-size: 40px; letter-spacing: -0.01em; white-space: nowrap; border: 2px solid rgba(240, 86, 106, 0.65); }
    #${id}-cap span { display: inline-block; margin-right: 0.26em; opacity: 0; }
    #${id}-cap span:last-child { margin-right: 0; }
  </style>
  <div id="root" data-composition-id="${id}" data-width="${W}" data-height="${H}">
    <div id="${id}-cam">
      <img id="${id}-img" src="assets/${img}.png" alt="" />
      <div id="${id}-mark"></div>
      <svg id="${id}-ptr" viewBox="0 0 24 24"><path d="M3 2 L3 19 L7.6 14.6 L10.6 21.4 L13.6 20.1 L10.7 13.4 L17 13.4 Z" fill="#FFFCF0" stroke="#100F0F" stroke-width="1.4" stroke-linejoin="round"/></svg>
    </div>
    <div id="${id}-cap" data-layout-allow-overlap>${words.map((w, i) => `<span id="${id}-w${i}">${esc(w)}</span>`).join('')}</div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    const cam = "#${id}-cam";
    ${first
      ? `tl.fromTo(cam, { opacity: 0, scale: 1.04, x: -25, y: -14 }, { opacity: 1, scale: 1, x: 0, y: 0, duration: 0.5, ease: "expo.out" }, 0);`
      : `tl.fromTo(cam, { scale: 1.06, x: -38, y: -22, filter: "blur(6px)" }, { scale: 1, x: 0, y: 0, filter: "blur(0px)", duration: 0.45, ease: "expo.out" }, 0);`}
    tl.to(cam, { scale: ${c.s}, x: ${c.x}, y: ${c.y}, duration: 1.05, ease: "power2.inOut" }, 0.5);
    tl.fromTo("#${id}-ptr", { x: ${from.x}, y: ${from.y}, scale: 1, opacity: 0 }, { x: ${Math.round(c.cx)}, y: ${Math.round(c.cy)}, scale: ${(1 / c.s).toFixed(3)}, opacity: 1, duration: 1.0, ease: "power3.inOut" }, 0.4);
    tl.to("#${id}-mark", { opacity: 1, duration: 0.25, ease: "power2.out" }, 1.25);
    tl.to("#${id}-ptr", { scale: ${(0.8 / c.s).toFixed(3)}, duration: 0.09, ease: "power2.in" }, 1.55);
    tl.to("#${id}-ptr", { scale: ${(1 / c.s).toFixed(3)}, duration: 0.16, ease: "power2.out" }, 1.64);
    ${words.map((_, i) => `tl.fromTo("#${id}-w${i}", { opacity: 0, filter: "blur(6px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.14, ease: "power2.out" }, ${(0.55 + i * 0.08).toFixed(2)});`).join('\n    ')}
    window.__timelines["${id}"] = tl;
  </script>
</template>
`;
}

function introHtml(title) {
  const words = title.split(' ');
  return `<template>
  <style>
    #root { position: absolute; inset: 0; background: radial-gradient(120% 90% at 50% 40%, #2A1416 0%, #100F0F 62%); display: flex; flex-direction: column; align-items: center; justify-content: center; }
    #intro-kicker { color: #FFA3A3; font-family: Inter, sans-serif; font-weight: 700; font-size: 22px; letter-spacing: 0.18em; text-transform: uppercase; opacity: 0; }
    #intro-title { margin-top: 14px; color: #FFFCF0; font-family: Inter, sans-serif; font-weight: 900; font-size: 76px; letter-spacing: -0.03em; }
    #intro-title span { display: inline-block; margin: 0 0.12em; opacity: 0; }
    #intro-bar { margin-top: 22px; width: 220px; height: 6px; border-radius: 6px; background: linear-gradient(90deg, #FF8A75, #F0566A, #9E1628); transform-origin: 0 50%; }
  </style>
  <div id="root" data-composition-id="intro" data-width="${W}" data-height="${H}">
    <div id="intro-kicker">backsAIde · Hilfe</div>
    <div id="intro-title">${words.map((w, i) => `<span id="intro-w${i}">${esc(w)}</span>`).join('')}</div>
    <div id="intro-bar"></div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#intro-kicker", { opacity: 0, filter: "blur(6px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.2, ease: "power2.out" }, 0.1);
    ${words.map((_, i) => `tl.fromTo("#intro-w${i}", { opacity: 0, filter: "blur(8px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.16, ease: "power2.out" }, ${(0.22 + i * 0.09).toFixed(2)});`).join('\n    ')}
    tl.fromTo("#intro-bar", { scaleX: 0 }, { scaleX: 1, duration: 0.55, ease: "expo.out" }, 0.4);
    tl.to("#root", { opacity: 0, filter: "blur(6px)", duration: 0.18, ease: "power3.in" }, ${(INTRO - 0.2).toFixed(2)});
    window.__timelines["intro"] = tl;
  </script>
</template>
`;
}

for (const [vid, v] of Object.entries(VIDEOS)) {
  const dir = join(OUT, vid);
  mkdirSync(join(dir, 'compositions'), { recursive: true });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  const hosts = [`      <div id="intro" data-composition-id="intro" data-composition-src="compositions/intro.html" data-start="0" data-duration="${INTRO}" data-track-index="1" data-track-kind="graphics" data-width="${W}" data-height="${H}"></div>`];
  writeFileSync(join(dir, 'compositions/intro.html'), introHtml(v.title));
  v.scenes.forEach(([img, target, caption, force], i) => {
    const box = shots[img]?.[target] ?? EXTRA[img]?.[target];
    if (!box) throw new Error(`${vid}: no box ${img}.${target}`);
    copyFileSync(join(SHOTS, `${img}.png`), join(dir, 'assets', `${img}.png`));
    const id = `s${i + 1}`;
    const last = i === v.scenes.length - 1;
    const dur = last ? SCENE + 1.4 : SCENE;
    writeFileSync(join(dir, 'compositions', `${id}.html`), sceneHtml(id, img, box, caption, force, i === 0));
    const start = (INTRO + i * SCENE).toFixed(2);
    hosts.push(`      <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${start}" data-duration="${dur.toFixed(2)}" data-track-index="1" data-track-kind="graphics" data-width="${W}" data-height="${H}"></div>`);
  });
  const total = (INTRO + v.scenes.length * SCENE + 1.4).toFixed(2);
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${W}px; height: ${H}px; overflow: hidden; background: #100F0F; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}">
${hosts.join('\n')}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`);
  writeFileSync(join(dir, 'hyperframes.json'), readFileSync(join(OUT, 'vorlage', 'hyperframes.json')));
  writeFileSync(join(dir, 'package.json'), readFileSync(join(OUT, 'vorlage', 'package.json')));
  console.log(`${vid}: ${v.scenes.length} scenes, ${total} s`);
}
