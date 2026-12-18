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
async function draw(svgs, out) {
  const w = Math.max(1, Math.round(out.clientWidth || window.innerWidth));
  const h = Math.max(1, Math.round(out.clientHeight || window.innerHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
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
export async function bake(svg, over = []) {
  const canvas = document.createElement('img');
  canvas.alt = '';
  canvas.decoding = 'sync';
  canvas.className = svg.getAttribute('class') || '';
  canvas.style.cssText = svg.style.cssText;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.width = '100%'; canvas.style.height = '100%';
  svg.after(canvas);
  canvas.style.visibility = 'hidden';
  const ok = await draw([svg, ...over], canvas);
  if (!ok) { canvas.remove(); return svg; }
  canvas.style.visibility = '';
  svg.style.display = 'none';
  baked.push({ svgs: [svg, ...over], canvas });
  return canvas;
}

let timer = 0;
window.addEventListener('resize', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { for (const b of baked) draw(b.svgs, b.canvas); }, 200);
});
