// Tunings tab (SPEC 7.3, screen 13) and New tuning (SPEC 7.4, screen 14).

import { parseNote, midiToFreq, midiToName, A4_MIN, A4_MAX } from './music.js?v=20';
import {
  INSTRUMENTS, tuningsFor, currentTuning, favoriteIds, toggleFavorite, standardNotes,
  shortNotes, NEW_DOWN, NEW_UP, midiNotes,
} from './tunings.js?v=20';
import { bake, grain } from './bake.js?v=20';

const $ = (id) => document.getElementById(id);
const CHECK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#32D74B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
const STAR = '<svg width="20" height="20" viewBox="0 0 24 24" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';

/** Segmented control (SPEC 7.3): options [[value, label]]. The highlight is one element that slides. */
function segment(host, options, value, pick) {
  let pill = host.querySelector('.seg-pill');
  if (!pill) {
    host.textContent = '';
    pill = document.createElement('span'); pill.className = 'seg-pill'; pill.setAttribute('aria-hidden', 'true');
    host.appendChild(pill);
  }
  for (const b of host.querySelectorAll('button')) b.remove(); // keep the highlight attached, or its slide stops
  options.forEach(([v, label], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', String(v === value));
    b.addEventListener('click', () => {
      if (v === value) return;
      // slide at once; the page is redrawn after the change
      host.style.setProperty('--i', i);
      for (const x of host.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
      pick(v);
    });
    host.appendChild(b);
  });
  host.style.setProperty('--n', options.length);
  host.style.setProperty('--i', Math.max(0, options.findIndex(([v]) => v === value)));
}

/** − / + buttons that repeat while held (A4 has 52 steps). */
function repeatButton(btn, step) {
  let t = 0;
  const stop = () => { clearTimeout(t); t = 0; };
  const run = (delay) => { step(); t = setTimeout(() => run(70), delay); };
  btn.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); run(450); } });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
  // keyboard and VoiceOver
  btn.addEventListener('click', (e) => { if (e.detail === 0) step(); });
}

export function createPages({ settings, save, changed }) {
  // ---------- Tunings ----------
  function setTuningConfig(patch) {
    Object.assign(settings, patch, { tuning: 'std' }); // SPEC 7.3: type or strings → back to Standard
    save();
    changed('tuning');
    renderTunings();
  }

  function rowFor(t, cur, favs) {
    const on = t.id === cur.id, fav = favs.includes(t.id);
    const row = document.createElement('div');
    row.className = 'trow' + (on ? ' on' : '');
    row.innerHTML = `<button type="button" class="tpick" aria-pressed="${on}"><span class="two"><span class="tname"></span><span class="tnotes"></span></span>${on ? CHECK : ''}</button><button type="button" class="star" aria-pressed="${fav}">${STAR}</button>`;
    row.querySelector('.tname').textContent = t.name;
    row.querySelector('.tnotes').textContent = shortNotes(t.notes);
    const star = row.querySelector('.star');
    star.setAttribute('aria-label', `Favorite: ${t.name}`);
    row.querySelector('.tpick').addEventListener('click', () => {
      if (settings.tuning === t.id) return;
      settings.tuning = t.id;
      save();
      changed('tuning');
      renderTunings();
    });
    star.addEventListener('click', () => {
      toggleFavorite(settings, t.id);
      save();
      star.setAttribute('aria-pressed', String(favoriteIds(settings).includes(t.id)));
    });
    return row;
  }

  function renderTunings() {
    const cur = currentTuning(settings);
    $('tn-summary').textContent = `${INSTRUMENTS[settings.inst].label} · ${settings.n} strings · ${cur.name}`;
    segment($('seg-inst'), Object.entries(INSTRUMENTS).map(([k, v]) => [k, v.label]), settings.inst,
      (inst) => setTuningConfig({ inst, n: INSTRUMENTS[inst].strings[0] }));
    segment($('seg-n'), INSTRUMENTS[settings.inst].strings.map((n) => [n, `${n} strings`]), settings.n,
      (n) => setTuningConfig({ n }));
    renderA4();
    renderDetect();

    const favs = favoriteIds(settings);
    const groups = new Map();
    for (const t of tuningsFor(settings)) {
      if (!groups.has(t.group)) groups.set(t.group, []);
      groups.get(t.group).push(t);
    }
    const host = $('tn-groups');
    host.textContent = '';
    for (const [title, list] of groups) {
      if (title === 'Custom') continue;
      const sec = document.createElement('section');
      sec.className = 'group';
      sec.innerHTML = '<h2></h2><div class="gcard tlist"></div>';
      sec.firstChild.textContent = title;
      for (const t of list) sec.lastChild.appendChild(rowFor(t, cur, favs));
      host.appendChild(sec);
    }
    const custom = $('tn-custom');
    custom.textContent = '';
    custom.className = '';
    const mine = groups.get('Custom') || [];
    if (mine.length) {
      custom.className = 'gcard tlist';
      for (const t of mine) custom.appendChild(rowFor(t, cur, favs));
    }
  }

  function renderA4() {
    $('a4-value').textContent = `${settings.a4} Hz`;
    $('a4-down').disabled = settings.a4 <= A4_MIN;
    $('a4-up').disabled = settings.a4 >= A4_MAX;
  }
  let a4Timer = 0;
  const stepA4 = (d) => {
    const v = Math.min(A4_MAX, Math.max(A4_MIN, settings.a4 + d));
    if (v === settings.a4) return;
    settings.a4 = v;
    renderA4();
    // save and rebuild once the buttons rest
    clearTimeout(a4Timer);
    a4Timer = setTimeout(() => { save(); changed('a4'); }, 250);
  };
  repeatButton($('a4-down'), () => stepA4(-1));
  repeatButton($('a4-up'), () => stepA4(1));

  function renderDetect() {
    const manual = settings.detect === 'manual';
    $('detect-hint').textContent = manual ? 'You pick the string yourself' : 'The app recognizes the string you play';
    segment($('seg-detect'), [['auto', 'Automatic'], ['manual', 'Manual']], settings.detect, (d) => {
      settings.detect = d;
      save();
      changed('detect');
      renderDetect();
    });
  }

  // ---------- New tuning ----------
  let std = [], midis = [], fav = true;

  function openEditor() {
    std = standardNotes(settings.inst, settings.n).map(parseNote);
    midis = std.slice();
    fav = true;
    $('new-name').value = 'My tuning';
    $('new-sub').textContent = `Strings · ${INSTRUMENTS[settings.inst].label}, ${settings.n} strings`;
    const host = $('new-rows');
    host.textContent = '';
    const n = std.length;
    std.forEach((_, i) => {
      const r = document.createElement('div');
      r.className = 'nrow';
      r.innerHTML = `<span class="nnum">${n - i}</span><span class="two" style="flex:1;gap:2px"><span class="nnote"></span><span class="nsub"></span></span>
        <button type="button" class="round" aria-label="Half step down, string ${n - i}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>
        <button type="button" class="round" aria-label="Half step up, string ${n - i}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg></button>`;
      const [down, up] = r.querySelectorAll('button');
      down.addEventListener('click', () => shift(i, -1));
      up.addEventListener('click', () => shift(i, 1));
      host.appendChild(r);
    });
    renderEditor();
  }

  function shift(i, d) {
    midis[i] = Math.max(std[i] - NEW_DOWN, Math.min(std[i] + NEW_UP, midis[i] + d));
    renderEditor();
  }

  function renderEditor() {
    const rows = $('new-rows').children;
    midis.forEach((m, i) => {
      const r = rows[i], diff = m - std[i];
      r.querySelector('.nnote').textContent = midiToName(m).full;
      const sub = r.querySelector('.nsub');
      const hz = `${midiToFreq(m, settings.a4).toFixed(1)} Hz`;
      sub.textContent = diff ? `${hz} · ${diff > 0 ? '+' : '−'}${Math.abs(diff)} semitone${Math.abs(diff) > 1 ? 's' : ''}` : hz;
      sub.classList.toggle('changed', diff !== 0);
      const [down, up] = r.querySelectorAll('button');
      down.disabled = diff <= -NEW_DOWN;
      up.disabled = diff >= NEW_UP;
    });
    $('new-result').textContent = midis.map((m) => midiToName(m).name).join(' ');
    $('new-fav').setAttribute('aria-checked', String(fav));
  }

  $('new-reset').addEventListener('click', () => { midis = std.slice(); renderEditor(); });
  $('new-fav').addEventListener('click', () => { fav = !fav; renderEditor(); });
  $('new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('new-save').addEventListener('click', () => {
    const name = $('new-name').value.trim() || 'My tuning';
    const id = `c${Date.now().toString(36)}`;
    settings.custom = [...settings.custom, { id, name, inst: settings.inst, n: settings.n, notes: midiNotes(midis) }];
    if (fav) toggleFavorite(settings, id);
    save();
    location.replace('#tunings');
  });

  // ---------- background (drawn once, as a picture) ----------
  let baked = false;
  function bakePages() {
    if (baked) return;
    baked = true;
    const svg = document.querySelector('#tunings .page-bg');
    const copy = svg.cloneNode(true);
    copy.querySelector('.top-glow').remove(); // screen 14 has no glow at the top
    for (const f of copy.querySelectorAll('[id]')) f.id += '-n';
    for (const g of copy.querySelectorAll('[filter]')) g.setAttribute('filter', g.getAttribute('filter').replace(')', '-n)'));
    $('new').prepend(copy);
    const g = document.querySelector('#tunings .grain').cloneNode();
    copy.after(g);
    bake(svg, [], 1);
    bake(copy, [], 1);
    grain(document.querySelector('#tunings .grain'));
    grain(g);
  }

  return { renderTunings, openEditor, bakePages };
}
