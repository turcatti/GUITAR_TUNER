// Turns a decorative SVG (blur, grain) into a plain PNG picture once.
// The browser can re-raster an SVG filter many times a second when anything near it
// changes; an <img> of a PNG is decoded once and then only composited.

const baked = [];

const load = (svg, pw, ph) => new Promise((resolve) => {
  const copy = svg.cloneNode(true);
  copy.removeAttribute('class');
  copy.removeAttribute('style');
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', pw);
  copy.setAttribute('height', ph);
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
});

// svgs are drawn one over the other into one picture
async function draw(svgs, out, maxDpr = 3) {
  const w = Math.max(1, Math.round(out.clientWidth || window.innerWidth));
  const h = Math.max(1, Math.round(out.clientHeight || window.innerHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  const imgs = await Promise.all(svgs.map((s) => load(s, pw, ph)));
  if (imgs.some((i) => !i)) return false;
  const canvas = document.createElement('canvas');
  canvas.width = pw; canvas.height = ph;
  const g = canvas.getContext('2d');
  for (const i of imgs) g.drawImage(i, 0, 0, pw, ph);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) return false;
  const old = out.src;
  return new Promise((resolve) => {
    out.onload = () => { if (old) URL.revokeObjectURL(old); resolve(true); };
    out.onerror = () => resolve(false);
    out.src = URL.createObjectURL(blob);
  });
}

// Replaces svg with a picture of the same look (with `over` drawn on top); keeps the SVG if baking fails.
// maxDpr: pure blur needs no more than 1 pixel per point (9× fewer pixels than a 3× screen); grain needs full detail.
export async function bake(svg, over = [], maxDpr = 3) {
  const canvas = document.createElement('img');
  canvas.alt = '';
  canvas.decoding = 'sync';
  canvas.className = svg.getAttribute('class') || '';
  canvas.style.cssText = svg.style.cssText;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.width = '100%'; canvas.style.height = '100%';
  svg.after(canvas);
  canvas.style.visibility = 'hidden';
  const ok = await draw([svg, ...over], canvas, maxDpr);
  if (!ok) { canvas.remove(); return svg; }
  canvas.style.visibility = '';
  svg.style.display = 'none';
  baked.push({ svgs: [svg, ...over], canvas, maxDpr });
  return canvas;
}

let timer = 0;
window.addEventListener('resize', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { for (const b of baked) draw(b.svgs, b.canvas, b.maxDpr); }, 200);
});

// ---------- grain ----------
// The film grain of the design (feTurbulence over the whole 390 × 844 artboard) drawn
// once as a small seamless tile and repeated: a fraction of the pixels of a full-screen
// picture, and one tile serves every screen.
const TILE = 256; // design points
let grainUrl = null, grainPx = 0;
const grainEls = new Set();

function grainTile(px) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${TILE} ${TILE}">
    <filter id="g" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0.5 0 0 0 -0.12"/></filter>
    <rect width="${TILE}" height="${TILE}" filter="url(#g)" opacity="0.55"/></svg>`;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = px;
      c.getContext('2d').drawImage(img, 0, 0, px, px);
      c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/png');
    };
    img.onerror = () => resolve(null);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

// one design point = s CSS pixels, as with preserveAspectRatio="… slice" on a 390 × 844 viewBox
const pointSize = () => Math.max(window.innerWidth / 390, window.innerHeight / 844);

async function paintGrain() {
  const size = TILE * pointSize();
  const px = Math.round(size * Math.min(window.devicePixelRatio || 1, 3));
  if (px !== grainPx) {
    grainPx = px;
    const url = await grainTile(px);
    if (!url) return;
    if (grainUrl) URL.revokeObjectURL(grainUrl);
    grainUrl = url;
  }
  for (const el of grainEls) {
    el.style.backgroundImage = `url("${grainUrl}")`;
    el.style.backgroundSize = `${size}px ${size}px`;
  }
}

/** Cover el with the design's grain. */
export function grain(el) {
  grainEls.add(el);
  if (grainUrl && grainPx) { el.style.backgroundImage = `url("${grainUrl}")`; el.style.backgroundSize = `${TILE * pointSize()}px ${TILE * pointSize()}px`; }
  else paintGrain();
}
window.addEventListener('resize', () => { clearTimeout(grainTimer); grainTimer = setTimeout(paintGrain, 200); });
let grainTimer = 0;
