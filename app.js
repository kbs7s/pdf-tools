import * as pdfjsLib from './lib/pdf.min.mjs';
import { STRINGS } from './i18n.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.mjs', import.meta.url).href;
const { PDFDocument, degrees, rgb, StandardFonts } = window.PDFLib;

/* ---------------- i18n ---------------- */
let lang = 'en';
try { lang = localStorage.getItem('lang') || ''; } catch {}
if (!STRINGS[lang]) lang = (navigator.language || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';

function t(key, vars = {}) {
  let s = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return s;
}
function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
  document.getElementById('langBtn').textContent = t('langOther');
  document.title = t('appName');
  if (document.getElementById('themeBtn')) applyTheme();
}
document.getElementById('langBtn').addEventListener('click', () => {
  lang = lang === 'ar' ? 'en' : 'ar';
  try { localStorage.setItem('lang', lang); } catch {}
  applyLang();
  route(true);
});

/* ---------------- light / dark ---------------- */
const THEME_ICONS = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
};
function applyTheme() {
  const th = document.documentElement.dataset.theme || 'auto';
  const b = document.getElementById('themeBtn');
  b.innerHTML = THEME_ICONS[th]; b.title = t('theme_' + th); b.setAttribute('aria-label', t('theme_' + th));
  const dark = th === 'dark' || (th === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#1b1f27' : '#d6453d');
}
document.getElementById('themeBtn').addEventListener('click', () => {
  const order = ['auto', 'dark', 'light'];
  const next = order[(order.indexOf(document.documentElement.dataset.theme || 'auto') + 1) % 3];
  if (next === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
  try { if (next === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', next); } catch {}
  applyTheme();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

/* ---------------- helpers ---------------- */
const $app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function h(html) { const tpl = document.createElement('template'); tpl.innerHTML = html.trim(); return tpl.content.firstElementChild; }
function fmtSize(b) { if (b < 1024) return b + ' B'; if (b < 1048576) return (b / 1024).toFixed(0) + ' KB'; return (b / 1048576).toFixed(1) + ' MB'; }
function baseName(name) { return name.replace(/\.[^.]+$/, ''); }
const sleep0 = () => new Promise(r => setTimeout(r, 0));

const busyEl = document.getElementById('busy');
const busyText = document.getElementById('busyText');
function busy(on, text) { busyEl.classList.toggle('on', !!on); busyText.textContent = text || t('working'); }
async function progress(text) { busyText.textContent = text; await sleep0(); }

async function readBytes(file) { return new Uint8Array(await file.arrayBuffer()); }

function friendlyError(e) {
  const m = String(e && (e.message || e));
  if (/encrypt|password/i.test(m) || (e && e.name === 'PasswordException')) return t('encrypted');
  if (/Failed to parse|Invalid PDF|No PDF header|InvalidPDF/i.test(m)) return t('badPdf');
  return t('genericError', { msg: m });
}

async function loadLib(bytes) {
  try { return await PDFDocument.load(bytes); }
  catch (e) { throw new Error(friendlyError(e)); }
}
async function loadJs(bytes) {
  try { return await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; }
  catch (e) { throw new Error(friendlyError(e)); }
}

/** Render a pdf.js page to a canvas. `opt.width` = target pixel width, or `opt.scale`. */
async function renderPage(pdf, num, opt = {}) {
  const page = await pdf.getPage(num);
  const vp1 = page.getViewport({ scale: 1 });
  let scale = opt.scale || (opt.width ? opt.width / vp1.width : 1);
  const maxSide = opt.maxSide || 4096;
  scale = Math.min(scale, maxSide / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return { canvas, width: vp1.width, height: vp1.height };
}
const canvasBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));

/** Parse "1-3, 5, 8-" into arrays of 0-based page indexes. */
function parseRanges(str, total) {
  const groups = [];
  for (const raw of str.split(/[,،;]+/)) {
    const part = raw.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    if (!part) continue;
    const m = part.match(/^(\d*)\s*[-–]\s*(\d*)$/) || part.match(/^(\d+)$/);
    if (!m) throw new Error(t('badRange', { r: part, total }));
    let a, b;
    if (m.length === 2) { a = b = +m[1]; } else { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; }
    if (a < 1 || b > total || a > b) throw new Error(t('badRange', { r: part, total }));
    const g = []; for (let i = a; i <= b; i++) g.push(i - 1);
    groups.push(g);
  }
  if (!groups.length) throw new Error(t('badRange', { r: str, total }));
  return groups;
}

/** Map a point in "visual" page space (as the page is shown, bottom-left origin) to PDF user space. */
function visualBox(page) {
  const crop = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  return { crop, rot, vw: swap ? crop.height : crop.width, vh: swap ? crop.width : crop.height };
}
function toUser(box, vx, vy) {
  const { crop, rot } = box; const W = crop.width, H = crop.height;
  let x, y;
  if (rot === 90) { x = W - vy; y = vx; }
  else if (rot === 180) { x = W - vx; y = H - vy; }
  else if (rot === 270) { x = vy; y = H - vx; }
  else { x = vx; y = vy; }
  return { x: x + crop.x, y: y + crop.y };
}
/** Draw an image upright as seen on screen, centred at visual (cx, cy), rotated `angle` degrees counter-clockwise. */
function drawImageVisual(page, box, img, cx, cy, w, hgt, angle = 0, opacity = 1) {
  const a = angle * Math.PI / 180;
  const vx = cx - (w / 2 * Math.cos(a) - hgt / 2 * Math.sin(a));
  const vy = cy - (w / 2 * Math.sin(a) + hgt / 2 * Math.cos(a));
  const p = toUser(box, vx, vy);
  const o = { x: p.x, y: p.y, width: w, height: hgt, rotate: degrees(box.rot + angle), opacity };
  if (img instanceof window.PDFLib.PDFEmbeddedPage) page.drawPage(img, o); else page.drawImage(img, o);
}

const hasArabic = s => /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(s);

/** Render text to a transparent PNG canvas (lets us use any language/font). */
function textCanvas(text, { px = 48, color = '#000', family = 'system-ui, sans-serif', weight = '700', scale = 3 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `${weight} ${px * scale}px ${family}`;
  ctx.font = font;
  const lines = String(text).split(/\r?\n/);
  const pad = px * scale * 0.2, lineH = px * scale * 1.3;
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width)) + pad * 2);
  const hh = Math.ceil(lines.length === 1 ? px * scale * 1.5 : lineH * lines.length + px * scale * 0.3);
  c.width = Math.max(w, 4); c.height = hh;
  ctx.font = font;
  const firstStrong = String(text).match(/[A-Za-z\u00C0-\u024F\u0590-\u08FF\uFB1D-\uFEFF]/);
  const rtl = !!(firstStrong && hasArabic(firstStrong[0]));
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = lines.length === 1 ? 'center' : (rtl ? 'right' : 'left');
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  const x = lines.length === 1 ? c.width / 2 : (rtl ? c.width - pad : pad);
  lines.forEach((l, i) => ctx.fillText(l, x, lines.length === 1 ? c.height / 2 : px * scale * 0.15 + lineH * (i + 0.5)));
  return { canvas: c, width: c.width / scale, height: c.height / scale };
}
async function embedCanvasPng(doc, canvas) {
  const blob = await canvasBlob(canvas, 'image/png');
  return doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
}
function hexToRgb(hex) { const n = parseInt(hex.slice(1), 16); return rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); }

/** Load an image file into a canvas (respects phone photo orientation), limited to maxSide px. */
function imageToCanvas(file, maxSide = 3000) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth, hh = img.naturalHeight;
      const s = Math.min(1, maxSide / Math.max(w, hh));
      w = Math.round(w * s); hh = Math.round(hh * s);
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      c.getContext('2d').drawImage(img, 0, 0, w, hh);
      URL.revokeObjectURL(url);
      resolve(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('badImage', { name: file.name }))); };
    img.src = url;
  });
}

/* ---------------- icons ---------------- */
const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  merge: ic('<path d="M8 3v5a4 4 0 0 0 4 4 4 4 0 0 1 4 4v5"/><path d="M16 3v5a4 4 0 0 1-4 4"/><path d="m13 18 3 3 3-3"/>'),
  split: ic('<path d="M12 3v18"/><path d="M5 7h4v10H5z"/><path d="M15 7h4v10h-4z"/>'),
  organize: ic('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  rotate: ic('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  delete: ic('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>'),
  compress: ic('<path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="m14 10 7-7"/><path d="m3 21 7-7"/>'),
  img2pdf: ic('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'),
  pdf2img: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m8 18 3-3 2 2 3-3"/>'),
  numbers: ic('<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>'),
  watermark: ic('<path d="M12 2.7s7 6.8 7 11.3a7 7 0 1 1-14 0c0-4.5 7-11.3 7-11.3z"/>'),
  sign: ic('<path d="M3 20c3 0 4-3 6-8s3-6 4-4-2 7 0 7 3-3 4-3 1 3 4 3"/><path d="M3 23h18"/>'),
  up: ic('<path d="m18 15-6-6-6 6"/>'),
  down: ic('<path d="m6 9 6 6 6-6"/>'),
  left: ic('<path d="m15 18-6-6 6-6"/>'),
  right: ic('<path d="m9 18 6-6-6-6"/>'),
  x: ic('<path d="M18 6 6 18M6 6l12 12"/>'),
  rotL: ic('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  rotR: ic('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  trash: ic('<path d="M3 6h18"/><path d="M19 6l-1 14H6L5 6"/>'),
  edit: ic('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  forms: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h4M7 14h10"/><path d="m14 8 1.5 1.5L18 7"/>'),
  ocr: ic('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8h10M7 12h10M7 16h6"/>'),
  protect: ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.9-1"/>'),
  scan: ic('<path d="M3 8V6a2 2 0 0 1 2-2h2M17 4h2a2 2 0 0 1 2 2v2M21 16v2a2 2 0 0 1-2 2h-2M7 20H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3.5"/>'),
  crop: ic('<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>'),
  redact: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="6" y="9" width="8" height="3" fill="currentColor"/><path d="M6 15h12"/>'),
  view: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  insert: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M12 11v6M9 14h6"/>'),
  extract: ic('<rect x="3" y="3" width="13" height="13" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m16 11-3-3-7 7"/><path d="M21 8v11a2 2 0 0 1-2 2H8"/>'),
  stamp: ic('<path d="M9 3h6l-1 7h3a2 2 0 0 1 2 2v3H5v-3a2 2 0 0 1 2-2h3z"/><path d="M5 19h14"/>'),
  nup: ic('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M12 5v14"/>'),
  gray: ic('<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'),
  repair: ic('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
  office2pdf: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>'),
  pdf2word: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m7.5 12 1.5 6 2-4 2 4 1.5-6"/>'),
  pdf2excel: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 12h8v6H8zM12 12v6M8 15h8"/>'),
  pdf2ppt: ic('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><rect x="7.5" y="12" width="9" height="6" rx="1"/>'),
  compare: ic('<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M5.5 9h2M16.5 9h2M5.5 13h2M16.5 13h2"/>'),
  upload: ic('<path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/>'),
};

/* ---------------- shared UI ---------------- */
function dropZone({ accept, multiple, label, onFiles }) {
  const z = h(`<label class="drop">
      <span style="color:var(--accent)">${ICONS.upload.replace('<svg', '<svg width="32" height="32"')}</span>
      <span class="big">${esc(label)}</span><small>${esc(t('dropHint'))}</small>
      <input type="file" accept="${accept}" ${multiple ? 'multiple' : ''}>
    </label>`);
  const input = z.querySelector('input');
  input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
  z.addEventListener('dragover', e => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', e => {
    e.preventDefault(); z.classList.remove('over');
    const files = [...e.dataTransfer.files].filter(f => matchAccept(f, accept));
    if (files.length) onFiles(multiple ? files : [files[0]]);
  });
  return z;
}
function matchAccept(f, accept) {
  return accept.split(',').some(a => {
    a = a.trim();
    if (a.endsWith('/*')) return f.type.startsWith(a.slice(0, -1));
    if (a.startsWith('.')) return f.name.toLowerCase().endsWith(a);
    return f.type === a;
  });
}
function addMoreButton(accept, onFiles) {
  const b = h(`<label class="btn">+ ${esc(t('addMore'))}<input type="file" accept="${accept}" multiple hidden></label>`);
  const i = b.querySelector('input');
  i.addEventListener('change', () => { if (i.files.length) onFiles([...i.files]); i.value = ''; });
  return b;
}

/** Reorderable list of items: {name, meta, thumb} */
function fileList(items, onChange) {
  const ul = h('<ul class="file-list"></ul>');
  items.forEach((it, i) => {
    const li = h(`<li>
      ${it.thumb ? `<img class="thumb" src="${it.thumb}" alt="">` : ''}
      <span class="name">${esc(it.name)}</span><span class="meta">${esc(it.meta || '')}</span>
      <button class="icon-btn" data-a="up" title="${esc(t('moveUp'))}" ${i === 0 ? 'disabled' : ''}>${ICONS.up}</button>
      <button class="icon-btn" data-a="down" title="${esc(t('moveDown'))}" ${i === items.length - 1 ? 'disabled' : ''}>${ICONS.down}</button>
      <button class="icon-btn" data-a="rm" title="${esc(t('remove'))}">${ICONS.x}</button></li>`);
    li.addEventListener('click', e => {
      const a = e.target.closest('button')?.dataset.a; if (!a) return;
      if (a === 'up') [items[i - 1], items[i]] = [items[i], items[i - 1]];
      if (a === 'down') [items[i + 1], items[i]] = [items[i], items[i + 1]];
      if (a === 'rm') items.splice(i, 1);
      onChange();
    });
    ul.appendChild(li);
  });
  return ul;
}

/** Show the finished file(s) with Download / Share buttons. outputs: [{name, data(Uint8Array|Blob), type}] */
async function showResult(view, outputs, extraHtml = '') {
  let file;
  if (outputs.length === 1) {
    const o = outputs[0];
    file = new File([o.data], o.name, { type: o.type || 'application/pdf' });
  } else {
    const zip = new JSZip();
    const seen = new Set();
    for (const o of outputs) {
      let n = o.name; let k = 2;
      while (seen.has(n)) n = o.name.replace(/(\.[^.]+)$/, `-${k++}$1`);
      seen.add(n); zip.file(n, o.data);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    file = new File([blob], view.zipName || 'files.zip', { type: 'application/zip' });
  }
  const url = URL.createObjectURL(file);
  const box = view.querySelector('.result-slot');
  const canShare = navigator.canShare && (() => { try { return navigator.canShare({ files: [file] }); } catch { return false; } })();
  box.innerHTML = '';
  const r = h(`<div class="result">
      <div><b>${esc(t('done'))}</b> ${esc(file.name)} · ${fmtSize(file.size)}</div>
      ${extraHtml}
      <div class="btn-row">
        <a class="btn primary" href="${url}" download="${esc(file.name)}">${esc(t('download'))}</a>
        ${canShare ? `<button class="btn" data-share>${esc(t('share'))}</button>` : ''}
        <button class="btn" data-again>${esc(t('startOver'))}</button>
      </div></div>`);
  r.querySelector('[data-share]')?.addEventListener('click', () => navigator.share({ files: [file], title: file.name }).catch(() => {}));
  r.querySelector('[data-again]').addEventListener('click', () => route(true));
  addContinue(r, file);
  box.appendChild(r);
  if (saveEnabled()) saveLocal(file, location.hash.slice(1)).then(ok => {
    if (ok && r.isConnected) r.querySelector('.btn-row').before(h(`<p class="hint" style="margin:0 0 8px"><a href="#files">${esc(t('savedNote'))}</a></p>`));
  });
  r.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Wrap an async action with busy overlay + error display. */
async function run(view, fn) {
  const err = view.querySelector('.err-slot');
  err.textContent = '';
  busy(true);
  try { await fn(); }
  catch (e) { console.error(e); err.textContent = (e && e.message) || friendlyError(e); err.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  finally { busy(false); }
}

function toolShell(id) {
  const v = h(`<section>
      <div class="tool-head"><a class="back" href="#">${lang === 'ar' ? '→' : '←'} ${esc(t('back'))}</a><h2>${esc(t('t_' + id))}</h2></div>
      <p class="tool-desc">${esc(t('d_' + id))}</p>
      <div class="result-slot"></div>
      <div class="panel body"></div>
      <div class="error err-slot"></div>
    </section>`);
  return v;
}
function seg(name, options, value) {
  return `<div class="seg">${options.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}>${esc(label)}</label>`).join('')}</div>`;
}
const val = (v, name) => v.querySelector(`[name="${name}"]:checked`)?.value ?? v.querySelector(`[name="${name}"]`)?.value;

/** Single PDF picker: calls onLoad(file, bytes) and shows the file name with a change button. */
function singlePdf(body, onLoad) {
  const zone = dropZone({ accept: 'application/pdf,.pdf', multiple: false, label: t('chooseFile'), onFiles: async ([f]) => {
    const view = body.closest('section');
    await run(view, async () => {
      const bytes = await readBytes(f);
      body.innerHTML = '';
      const head = h(`<div class="file-list" style="margin:0"><li style="list-style:none"><span class="name">${esc(f.name)}</span><span class="meta">${fmtSize(f.size)}</span><button class="btn small" data-change>${esc(t('change'))}</button></li></div>`);
      head.querySelector('[data-change]').addEventListener('click', () => route(true));
      body.appendChild(head);
      await onLoad(f, bytes);
    });
  } });
  body.appendChild(zone);
}

/* ---------------- tools ---------------- */
const TOOLS = [
  { id: 'view', render: toolView },
  { id: 'merge', render: toolMerge },
  { id: 'split', render: toolSplit },
  { id: 'organize', render: toolOrganize },
  { id: 'rotate', render: toolOrganize },
  { id: 'delete', render: toolOrganize },
  { id: 'insert', render: toolInsert },
  { id: 'compress', render: toolCompress },
  { id: 'crop', render: toolCrop },
  { id: 'scan', render: toolScan },
  { id: 'img2pdf', render: toolImg2Pdf },
  { id: 'pdf2img', render: toolPdf2Img },
  { id: 'office2pdf', render: toolOffice2Pdf },
  { id: 'pdf2word', render: toolPdf2Office },
  { id: 'pdf2excel', render: toolPdf2Office },
  { id: 'pdf2ppt', render: toolPdf2Office },
  { id: 'extract', render: toolExtract },
  { id: 'ocr', render: toolOcr },
  { id: 'edit', render: toolEdit },
  { id: 'forms', render: toolForms },
  { id: 'sign', render: toolSign },
  { id: 'stamp', render: toolStamp },
  { id: 'numbers', render: toolNumbers },
  { id: 'watermark', render: toolWatermark },
  { id: 'nup', render: toolNup },
  { id: 'gray', render: toolGray },
  { id: 'compare', render: toolCompare },
  { id: 'redact', render: toolRedact },
  { id: 'protect', render: toolProtect },
  { id: 'unlock', render: toolUnlock },
  { id: 'repair', render: toolRepair },
];

/* Merge */
function toolMerge() {
  const v = toolShell('merge'); v.zipName = 'merged.zip';
  const body = v.querySelector('.body');
  const files = [];
  const add = async list => {
    for (const f of list) files.push({ file: f, name: f.name, meta: fmtSize(f.size) });
    draw();
  };
  function draw() {
    body.innerHTML = '';
    if (!files.length) { body.appendChild(dropZone({ accept: 'application/pdf,.pdf', multiple: true, label: t('chooseFiles'), onFiles: add })); return; }
    body.appendChild(fileList(files, draw));
    const row = h(`<div class="btn-row"></div>`);
    row.appendChild(addMoreButton('application/pdf,.pdf', add));
    const go = h(`<button class="btn primary" ${files.length < 2 ? 'disabled' : ''}>${esc(t('mergeBtn'))}</button>`);
    go.addEventListener('click', () => run(v, async () => {
      const out = await PDFDocument.create();
      for (let i = 0; i < files.length; i++) {
        await progress(`${files[i].name} (${i + 1}/${files.length})`);
        const src = await loadLib(await readBytes(files[i].file)).catch(e => { throw new Error(`${files[i].name}: ${e.message}`); });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach(p => out.addPage(p));
      }
      await showResult(v, [{ name: 'merged.pdf', data: await out.save() }]);
    }));
    row.appendChild(go);
    body.appendChild(row);
    if (files.length < 2) body.appendChild(h(`<p class="hint">${esc(t('mergeNeed2'))}</p>`));
  }
  draw();
  return v;
}

/* Split */
function toolSplit() {
  const v = toolShell('split');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const src = await loadLib(bytes);
    const total = src.getPageCount();
    const name = baseName(file.name);
    v.zipName = name + '-split.zip';
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: total }))}</p>
        <div class="field" style="margin-top:12px"><span>${esc(t('splitMode'))}</span>
          ${seg('mode', [['each', t('splitEach')], ['every', t('splitEvery')], ['ranges', t('splitRanges')], ['extract', t('splitExtract')]], 'each')}</div>
        <div class="opts">
          <label class="field hidden" data-for="every"><span>${esc(t('splitN'))}</span><input type="number" name="n" min="1" max="${total}" value="2"></label>
          <label class="field hidden" data-for="ranges"><span>${esc(t('splitRangesLabel'))}</span><input type="text" name="ranges" placeholder="1-3, 4-6" dir="ltr"><small class="hint">${esc(t('rangesHint'))}</small></label>
          <label class="field hidden" data-for="extract"><span>${esc(t('splitExtractLabel'))}</span><input type="text" name="extract" placeholder="1, 3, 5-7" dir="ltr"><small class="hint">${esc(t('rangesHint'))}</small></label>
        </div>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('splitBtn'))}</button></div></div>`);
    const sync = () => opts.querySelectorAll('[data-for]').forEach(n => n.classList.toggle('hidden', n.dataset.for !== val(opts, 'mode')));
    opts.addEventListener('change', sync); sync();
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const mode = val(opts, 'mode');
      let groups;
      if (mode === 'each') groups = src.getPageIndices().map(i => [i]);
      else if (mode === 'every') {
        const n = Math.max(1, parseInt(val(opts, 'n')) || 1); groups = [];
        for (let i = 0; i < total; i += n) groups.push(src.getPageIndices().slice(i, i + n));
      } else if (mode === 'ranges') groups = parseRanges(val(opts, 'ranges'), total);
      else groups = [parseRanges(val(opts, 'extract'), total).flat()];
      const outs = [];
      for (let gi = 0; gi < groups.length; gi++) {
        await progress(t('processingPage', { n: gi + 1, total: groups.length }));
        const g = groups[gi];
        const doc = await PDFDocument.create();
        (await doc.copyPages(src, g)).forEach(p => doc.addPage(p));
        const label = g.length === 1 ? `${g[0] + 1}` : `${g[0] + 1}-${g[g.length - 1] + 1}`;
        outs.push({ name: `${name}-${mode === 'extract' ? 'extract' : label}.pdf`, data: await doc.save() });
      }
      await showResult(v, outs);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Organize / rotate / delete */
function toolOrganize(id) {
  const v = toolShell(id);
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const src = await loadLib(bytes);
    const js = await loadJs(bytes);
    const orig = () => src.getPages().map((p, i) => ({ src: i, rot: 0, base: p.getRotation().angle }));
    let pages = orig();
    const thumbs = new Map();
    const wrap = h(`<div>
        <p class="hint">${esc(t('orgHint'))}</p>
        <div class="btn-row">
          <button class="btn small" data-all="-90">${ICONS.rotL.replace('<svg', '<svg width="16" height="16"')} ${esc(t('rotAllLeft'))}</button>
          <button class="btn small" data-all="90">${ICONS.rotR.replace('<svg', '<svg width="16" height="16"')} ${esc(t('rotAllRight'))}</button>
          <button class="btn small" data-reset>${esc(t('reset'))}</button>
        </div>
        <div class="pages"></div>
        <div class="btn-row"><button class="btn primary" data-save>${esc(t('save'))}</button></div></div>`);
    const grid = wrap.querySelector('.pages');
    const io = new IntersectionObserver(entries => {
      for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); loadThumb(+en.target.dataset.src, en.target); }
    }, { rootMargin: '300px' });
    let queue = Promise.resolve();
    function loadThumb(i, img) {
      if (thumbs.has(i)) { img.src = thumbs.get(i); return; }
      queue = queue.then(async () => {
        const { canvas } = await renderPage(js, i + 1, { width: 220 });
        const url = canvas.toDataURL('image/jpeg', 0.8);
        thumbs.set(i, url);
        grid.querySelectorAll(`img[data-src="${i}"]`).forEach(n => { n.src = url; });
      }).catch(console.error);
    }
    let dragFrom = null;
    function draw() {
      grid.innerHTML = '';
      pages.forEach((p, idx) => {
        const card = h(`<div class="pg" draggable="true">
            <span class="num">${idx + 1}</span>
            <div class="box"><img data-src="${p.src}" alt="" style="transform:rotate(${p.rot}deg)"></div>
            <div class="acts">
              <button class="icon-btn" data-a="back" title="${esc(t('moveUp'))}">${lang === 'ar' ? ICONS.right : ICONS.left}</button>
              <button class="icon-btn" data-a="l" title="${esc(t('rotLeft'))}">${ICONS.rotL}</button>
              <button class="icon-btn" data-a="del" title="${esc(t('remove'))}">${ICONS.trash}</button>
              <button class="icon-btn" data-a="r" title="${esc(t('rotRight'))}">${ICONS.rotR}</button>
              <button class="icon-btn" data-a="fwd" title="${esc(t('moveDown'))}">${lang === 'ar' ? ICONS.left : ICONS.right}</button>
            </div></div>`);
        const img = card.querySelector('img');
        if (thumbs.has(p.src)) img.src = thumbs.get(p.src); else io.observe(img);
        card.addEventListener('click', e => {
          const a = e.target.closest('button')?.dataset.a; if (!a) return;
          if (a === 'l') p.rot = (p.rot + 270) % 360;
          if (a === 'r') p.rot = (p.rot + 90) % 360;
          if (a === 'del') pages.splice(idx, 1);
          if (a === 'back' && idx > 0) [pages[idx - 1], pages[idx]] = [pages[idx], pages[idx - 1]];
          if (a === 'fwd' && idx < pages.length - 1) [pages[idx + 1], pages[idx]] = [pages[idx], pages[idx + 1]];
          draw();
        });
        touchDrag(card, grid, to => { if (to === idx) return; const [m] = pages.splice(idx, 1); pages.splice(to, 0, m); draw(); });
        card.addEventListener('dragstart', e => { dragFrom = idx; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(idx)); } catch {} });
        card.addEventListener('dragend', () => card.classList.remove('dragging'));
        card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('drop-target'); });
        card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
        card.addEventListener('drop', e => {
          e.preventDefault();
          if (dragFrom === null || dragFrom === idx) return;
          const [m] = pages.splice(dragFrom, 1); pages.splice(idx, 0, m); dragFrom = null; draw();
        });
        grid.appendChild(card);
      });
    }
    wrap.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => { pages.forEach(p => { p.rot = (p.rot + 360 + +b.dataset.all) % 360; }); draw(); }));
    wrap.querySelector('[data-reset]').addEventListener('click', () => { pages = orig(); draw(); });
    wrap.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      if (!pages.length) throw new Error(t('noPagesLeft'));
      const out = await PDFDocument.create();
      const copied = await out.copyPages(src, pages.map(p => p.src));
      copied.forEach((pg, i) => { pg.setRotation(degrees((pages[i].base + pages[i].rot) % 360)); out.addPage(pg); });
      await showResult(v, [{ name: baseName(file.name) + '-edited.pdf', data: await out.save() }]);
    }));
    body.appendChild(wrap);
    draw();
  });
  return v;
}

/** Long-press a card on a touch screen, then drag it to a new place in the grid. */
function touchDrag(card, grid, onDrop) {
  card.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('button')) return;
    const t0 = e.touches[0]; const sx = t0.clientX, sy = t0.clientY;
    let active = false, ghost = null, target = null, lastY = sy;
    const cards = () => [...grid.children];
    const timer = setTimeout(() => {
      active = true; navigator.vibrate?.(15);
      const r = card.getBoundingClientRect();
      ghost = card.cloneNode(true); ghost.classList.add('pg-ghost');
      Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
      ghost._dx = sx - r.left; ghost._dy = sy - r.top;
      document.body.appendChild(ghost); card.classList.add('dragging');
    }, 280);
    let scroller = null;
    const move = ev => {
      const p = ev.touches[0];
      if (!active) { if (Math.hypot(p.clientX - sx, p.clientY - sy) > 10) end(); return; }
      ev.preventDefault();
      lastY = p.clientY;
      ghost.style.left = p.clientX - ghost._dx + 'px'; ghost.style.top = p.clientY - ghost._dy + 'px';
      const under = document.elementFromPoint(p.clientX, p.clientY)?.closest('.pg');
      cards().forEach(c => c.classList.toggle('drop-target', c === under && c !== card));
      target = under && grid.contains(under) ? cards().indexOf(under) : target;
      if (!scroller) scroller = setInterval(() => { const edge = 70; if (lastY < edge) window.scrollBy(0, -12); else if (lastY > innerHeight - edge) window.scrollBy(0, 12); }, 16);
    };
    const end = () => {
      clearTimeout(timer); clearInterval(scroller);
      document.removeEventListener('touchmove', move); document.removeEventListener('touchend', end); document.removeEventListener('touchcancel', end);
      if (!active) return;
      ghost?.remove(); card.classList.remove('dragging'); cards().forEach(c => c.classList.remove('drop-target'));
      if (target !== null && target >= 0) onDrop(target);
    };
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
  }, { passive: true });
  card.addEventListener('contextmenu', e => { if (card.classList.contains('dragging')) e.preventDefault(); });
}

/* Images to PDF */
function toolImg2Pdf() {
  const v = toolShell('img2pdf');
  const body = v.querySelector('.body');
  const items = [];
  const accept = 'image/*';
  const add = list => {
    for (const f of list) items.push({ file: f, name: f.name, meta: fmtSize(f.size), thumb: URL.createObjectURL(f) });
    draw();
  };
  const opts = h(`<div class="opts">
      <div class="field"><span>${esc(t('pageSize'))}</span>${seg('size', [['a4', 'A4'], ['letter', 'Letter'], ['fit', t('sizeFit')]], 'a4')}</div>
      <div class="field"><span>${esc(t('orientation'))}</span>${seg('orient', [['auto', t('orAuto')], ['portrait', t('orPortrait')], ['landscape', t('orLandscape')]], 'auto')}</div>
      <div class="field"><span>${esc(t('margin'))}</span>${seg('margin', [['0', t('mNone')], ['20', t('mSmall')], ['40', t('mBig')]], '20')}</div>
    </div>`);
  function draw() {
    body.innerHTML = '';
    if (!items.length) { body.appendChild(dropZone({ accept, multiple: true, label: t('chooseImages'), onFiles: add })); return; }
    body.appendChild(fileList(items, draw));
    body.appendChild(opts);
    const row = h(`<div class="btn-row"></div>`);
    row.appendChild(addMoreButton(accept, add));
    const go = h(`<button class="btn primary">${esc(t('makePdf'))}</button>`);
    go.addEventListener('click', () => run(v, async () => {
      const out = await PDFDocument.create();
      const size = val(opts, 'size'), orient = val(opts, 'orient'), m = +val(opts, 'margin');
      for (let i = 0; i < items.length; i++) {
        await progress(t('processingPage', { n: i + 1, total: items.length }));
        const c = await imageToCanvas(items[i].file);
        const ctx = c.getContext('2d');
        ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        const blob = await canvasBlob(c, 'image/jpeg', 0.9);
        const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        const iw = c.width, ih = c.height;
        let pw, ph;
        if (size === 'fit') { pw = iw * 0.75 + 2 * m; ph = ih * 0.75 + 2 * m; }
        else {
          [pw, ph] = size === 'a4' ? [595.28, 841.89] : [612, 792];
          const land = orient === 'landscape' || (orient === 'auto' && iw > ih);
          if (land) [pw, ph] = [ph, pw];
        }
        const s = Math.min((pw - 2 * m) / iw, (ph - 2 * m) / ih);
        const w = iw * s, hh = ih * s;
        out.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - hh) / 2, width: w, height: hh });
      }
      const name = items.length === 1 ? baseName(items[0].name) + '.pdf' : 'images.pdf';
      await showResult(v, [{ name, data: await out.save() }]);
    }));
    row.appendChild(go);
    body.appendChild(row);
  }
  draw();
  return v;
}

/* PDF to images */
function toolPdf2Img() {
  const v = toolShell('pdf2img');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const name = baseName(file.name);
    v.zipName = name + '-images.zip';
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: js.numPages }))}</p>
        <div class="opts">
          <div class="field"><span>${esc(t('format'))}</span>${seg('fmt', [['jpg', 'JPG'], ['png', 'PNG']], 'jpg')}</div>
          <div class="field"><span>${esc(t('quality'))}</span>${seg('q', [['150', t('qNormal')], ['300', t('qHigh')]], '150')}</div>
          <label class="field"><span>${esc(t('whichPages'))}</span><input type="text" name="pages" placeholder="1-${js.numPages}" dir="ltr"></label>
        </div>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('convert'))}</button></div></div>`);
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const fmt = val(opts, 'fmt'), dpi = +val(opts, 'q');
      const sel = val(opts, 'pages').trim();
      const list = sel ? [...new Set(parseRanges(sel, js.numPages).flat())] : [...Array(js.numPages).keys()];
      const outs = [];
      for (let k = 0; k < list.length; k++) {
        await progress(t('processingPage', { n: k + 1, total: list.length }));
        const { canvas } = await renderPage(js, list[k] + 1, { scale: dpi / 72, maxSide: 5000 });
        const blob = await canvasBlob(canvas, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.9);
        canvas.width = canvas.height = 0;
        outs.push({ name: `${name}-${list[k] + 1}.${fmt}`, data: blob, type: blob.type });
      }
      await showResult(v, outs);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Page numbers */
function toolNumbers() {
  const v = toolShell('numbers');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const doc = await loadLib(bytes);
    const total = doc.getPageCount();
    const formats = [['{n}', '1'], ['{n} / {total}', '1 / ' + total], ['Page {n} of {total}', `Page 1 of ${total}`], ['- {n} -', '- 1 -'], ['صفحة {n} من {total}', `صفحة 1 من ${total}`]];
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: total }))}</p>
        <div class="opts">
          <label class="field"><span>${esc(t('position'))}</span><select name="pos">
            ${['BC', 'BR', 'BL', 'TC', 'TR', 'TL'].map(p => `<option value="${p}">${esc(t('pos' + p))}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('numFormat'))}</span><select name="fmt">
            ${formats.map(([f, ex]) => `<option value="${esc(f)}">${esc(ex)}</option>`).join('')}</select></label>
          <label class="field"><span>${esc(t('startAt'))}</span><input type="number" name="start" value="1" min="0"></label>
          <label class="field"><span>${esc(t('fontSize'))}</span><input type="number" name="size" value="12" min="6" max="72"></label>
          <label class="field"><span>${esc(t('color'))}</span><input type="color" name="color" value="#000000"></label>
        </div>
        <label class="check" style="margin-top:12px"><input type="checkbox" name="skip"> ${esc(t('skipFirst'))}</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" name="ar"> ${esc(t('arabicDigits'))}</label>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('addNumbers'))}</button></div></div>`);
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const work = await loadLib(bytes);
      const font = await work.embedFont(StandardFonts.Helvetica);
      const pos = val(opts, 'pos'), fmt = opts.querySelector('[name=fmt]').value;
      const start = parseInt(val(opts, 'start')) || 1, size = Math.max(4, +val(opts, 'size') || 12);
      const colorHex = val(opts, 'color');
      const skip = opts.querySelector('[name=skip]').checked, arDigits = opts.querySelector('[name=ar]').checked;
      const pages = work.getPages();
      const counted = skip ? pages.length - 1 : pages.length;
      const lastNum = start + counted - 1;
      const toAr = s => s.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
      for (let i = 0; i < pages.length; i++) {
        if (skip && i === 0) continue;
        await progress(t('processingPage', { n: i + 1, total: pages.length }));
        const n = start + i - (skip ? 1 : 0);
        let text = fmt.replace('{n}', n).replace('{total}', lastNum);
        if (arDigits) text = toAr(text);
        const page = pages[i];
        const box = visualBox(page);
        const margin = Math.max(18, size * 1.6);
        let w, hh, draw;
        if (/^[\x20-\x7E]*$/.test(text)) {
          w = font.widthOfTextAtSize(text, size); hh = size;
          draw = (vx, vy) => { const p = toUser(box, vx, vy); page.drawText(text, { x: p.x, y: p.y, size, font, color: hexToRgb(colorHex), rotate: degrees(box.rot) }); };
        } else {
          const tc = textCanvas(text, { px: size, color: colorHex, weight: '400' });
          const img = await embedCanvasPng(work, tc.canvas);
          w = tc.width; hh = tc.height;
          draw = (vx, vy) => drawImageVisual(page, box, img, vx + w / 2, vy + hh / 2 - size * 0.3, w, hh);
        }
        const vx = pos[1] === 'C' ? (box.vw - w) / 2 : pos[1] === 'L' ? margin : box.vw - margin - w;
        const vy = pos[0] === 'B' ? margin * 0.8 : box.vh - margin * 0.8 - size;
        draw(vx, vy);
      }
      await showResult(v, [{ name: baseName(file.name) + '-numbered.pdf', data: await work.save() }]);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Watermark */
function toolWatermark() {
  const v = toolShell('watermark');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const doc = await loadLib(bytes);
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: doc.getPageCount() }))}</p>
        <div class="opts">
          <label class="field" style="grid-column:1/-1"><span>${esc(t('wmText'))}</span><input type="text" name="text" value="${esc(t('wmDefault'))}"></label>
          <label class="field"><span>${esc(t('fontSize'))}</span><input type="number" name="size" value="60" min="8" max="300"></label>
          <label class="field"><span>${esc(t('color'))}</span><input type="color" name="color" value="#d6453d"></label>
          <label class="field"><span>${esc(t('opacity'))} <output>30%</output></span><input type="range" name="op" min="5" max="100" value="30"></label>
          <label class="field"><span>${esc(t('angle'))} <output>45°</output></span><input type="range" name="angle" min="-90" max="90" step="5" value="45"></label>
        </div>
        <div class="field" style="margin-top:12px"><span>${esc(t('layout'))}</span>${seg('layout', [['center', t('layCenter')], ['tile', t('layTile')]], 'center')}</div>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('addWatermark'))}</button></div></div>`);
    opts.querySelectorAll('input[type=range]').forEach(r => {
      const o = r.parentElement.querySelector('output');
      r.addEventListener('input', () => { o.textContent = r.name === 'op' ? r.value + '%' : r.value + '°'; });
    });
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const text = opts.querySelector('[name=text]').value.trim();
      if (!text) throw new Error(t('wmEmpty'));
      const work = await loadLib(bytes);
      const size = +val(opts, 'size') || 60, op = +val(opts, 'op') / 100, angle = +val(opts, 'angle');
      const tc = textCanvas(text, { px: size, color: val(opts, 'color'), family: 'system-ui, "Segoe UI", Tahoma, sans-serif' });
      const img = await embedCanvasPng(work, tc.canvas);
      const layout = val(opts, 'layout');
      const pages = work.getPages();
      for (let i = 0; i < pages.length; i++) {
        await progress(t('processingPage', { n: i + 1, total: pages.length }));
        const page = pages[i]; const box = visualBox(page);
        let w = tc.width, hh = tc.height;
        if (layout === 'center') {
          const fit = Math.min(1, (Math.hypot(box.vw, box.vh) * 0.85) / w);
          drawImageVisual(page, box, img, box.vw / 2, box.vh / 2, w * fit, hh * fit, angle, op);
        } else {
          const stepX = w + size * 2, stepY = hh + size * 2.5;
          for (let y = -box.vh * 0.2, row = 0; y < box.vh * 1.2; y += stepY, row++) {
            for (let x = -box.vw * 0.2 + (row % 2 ? stepX / 2 : 0); x < box.vw * 1.2; x += stepX) {
              drawImageVisual(page, box, img, x, y, w, hh, angle, op);
            }
          }
        }
      }
      await showResult(v, [{ name: baseName(file.name) + '-watermarked.pdf', data: await work.save() }]);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Sign */
function trimCanvas(c) {
  const ctx = c.getContext('2d');
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

function toolSign() {
  const v = toolShell('sign');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const total = js.numPages;
    let sig = null; // { url, aspect, canvas }
    const placements = []; // { page, x, y, w } as fractions of the page (top-left)
    let current = 1;

    const step1 = h(`<div style="margin-top:14px">
        <h3 style="margin:0 0 8px;font-size:16px">${esc(t('sigStep1'))}</h3>
        ${seg('sigmode', [['draw', t('sigDraw')], ['type', t('sigType')], ['upload', t('sigUpload')]], 'draw')}
        <div data-m="draw" style="margin-top:10px">
          <canvas class="sig-pad"></canvas>
          <div class="btn-row"><button class="btn small" data-clear>${esc(t('clear'))}</button>
            ${seg('pen', [['#111111', t('black')], ['#1a3fb0', t('blue')], ['#c0392b', t('red')]], '#1a3fb0')}</div>
        </div>
        <div data-m="type" class="hidden" style="margin-top:10px">
          <div class="opts" style="margin-top:0">
            <label class="field"><span>${esc(t('yourName'))}</span><input type="text" name="sname"></label>
            <label class="field"><span>${esc(t('style'))}</span><select name="sfont">
              <option value="'Segoe Script','Brush Script MT','Snell Roundhand',cursive">Script</option>
              <option value="'Lucida Handwriting','Bradley Hand','Comic Sans MS',cursive">Handwriting</option>
              <option value="Georgia,'Times New Roman',serif">Serif</option>
              <option value="system-ui,Tahoma,sans-serif">Sans</option></select></label>
          </div>
        </div>
        <div data-m="upload" class="hidden" style="margin-top:10px">
          <label class="btn">${esc(t('chooseImages'))}<input type="file" accept="image/*" hidden name="sfile"></label>
          <label class="check" style="margin-top:8px"><input type="checkbox" name="nowhite" checked> ${esc(t('removeWhite'))}</label>
          <div style="margin-top:8px"><img class="sig-preview hidden" alt=""></div>
        </div>
        <div class="btn-row"><button class="btn primary" data-use>${esc(t('useSig'))}</button></div>
      </div>`);
    const step2 = h(`<div class="hidden" style="margin-top:14px">
        <h3 style="margin:0 0 8px;font-size:16px">${esc(t('sigStep2'))}</h3>
        <div class="btn-row" style="margin-top:0"><img class="sig-preview" alt=""><button class="btn small" data-edit>${esc(t('editSig'))}</button></div>
        <p class="hint">${esc(t('sigPlaceHint'))}</p>
        <div class="pager"><button class="btn small" data-prev>${esc(t('prev'))}</button><span data-pn></span><button class="btn small" data-next>${esc(t('next'))}</button></div>
        <div class="stage-wrap"><div class="stage"><img alt=""></div></div>
        <div class="btn-row" style="justify-content:center"><button class="btn" data-here>${esc(t('placeHere'))}</button><button class="btn primary" data-save>${esc(t('signBtn'))}</button></div>
      </div>`);
    body.appendChild(step1); body.appendChild(step2);

    // mode switching
    step1.addEventListener('change', e => {
      if (e.target.name === 'sigmode') step1.querySelectorAll('[data-m]').forEach(n => n.classList.toggle('hidden', n.dataset.m !== e.target.value));
    });

    // drawing pad
    const pad = step1.querySelector('.sig-pad');
    const pctx = pad.getContext('2d');
    let drawn = false;
    function sizePad() {
      const r = pad.getBoundingClientRect(); const d = Math.min(window.devicePixelRatio || 1, 3);
      if (!r.width) return;
      pad.width = r.width * d; pad.height = r.height * d; pctx.setTransform(d, 0, 0, d, 0, 0);
      pctx.lineCap = 'round'; pctx.lineJoin = 'round'; drawn = false;
    }
    requestAnimationFrame(sizePad);
    let last = null;
    const pt = e => { const r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    pad.addEventListener('pointerdown', e => { e.preventDefault(); if (!pad.width || pad.width !== Math.round(pad.getBoundingClientRect().width * Math.min(window.devicePixelRatio || 1, 3))) { if (!drawn) sizePad(); } pad.setPointerCapture(e.pointerId); last = pt(e); });
    pad.addEventListener('pointermove', e => {
      if (!last) return; const p = pt(e);
      pctx.strokeStyle = val(step1, 'pen'); pctx.lineWidth = 2.6;
      pctx.beginPath(); pctx.moveTo(last.x, last.y); pctx.lineTo(p.x, p.y); pctx.stroke();
      last = p; drawn = true;
    });
    const endStroke = () => { last = null; };
    pad.addEventListener('pointerup', endStroke); pad.addEventListener('pointercancel', endStroke);
    step1.querySelector('[data-clear]').addEventListener('click', () => sizePad());

    // upload
    let uploaded = null;
    step1.querySelector('[name=sfile]').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { uploaded = await imageToCanvas(f, 1500); refreshUploadPreview(); }
      catch (err) { v.querySelector('.err-slot').textContent = err.message; }
    });
    step1.querySelector('[name=nowhite]').addEventListener('change', () => uploaded && refreshUploadPreview());
    function processedUpload() {
      const c = document.createElement('canvas'); c.width = uploaded.width; c.height = uploaded.height;
      const ctx = c.getContext('2d'); ctx.drawImage(uploaded, 0, 0);
      if (step1.querySelector('[name=nowhite]').checked) {
        const d = ctx.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < d.data.length; i += 4) {
          const m = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]);
          if (m > 200) d.data[i + 3] = 0; else if (m > 150) d.data[i + 3] = Math.round(255 * (200 - m) / 50);
        }
        ctx.putImageData(d, 0, 0);
      }
      return trimCanvas(c) || c;
    }
    function refreshUploadPreview() { const p = step1.querySelector('[data-m=upload] .sig-preview'); p.src = processedUpload().toDataURL(); p.classList.remove('hidden'); }

    step1.querySelector('[data-use]').addEventListener('click', () => {
      v.querySelector('.err-slot').textContent = '';
      const mode = val(step1, 'sigmode');
      let c = null;
      if (mode === 'draw') c = drawn ? trimCanvas(pad) : null;
      else if (mode === 'type') {
        const name = step1.querySelector('[name=sname]').value.trim();
        if (name) c = trimCanvas(textCanvas(name, { px: 40, color: val(step1, 'pen') || '#1a3fb0', family: step1.querySelector('[name=sfont]').value, weight: '400' }).canvas);
      } else if (uploaded) c = processedUpload();
      if (!c) { v.querySelector('.err-slot').textContent = t('sigEmpty'); return; }
      sig = { canvas: c, url: c.toDataURL('image/png'), aspect: c.width / c.height };
      step2.querySelector('.sig-preview').src = sig.url;
      step1.classList.add('hidden'); step2.classList.remove('hidden');
      placements.forEach(p => { p.h = undefined; });
      showPage(current);
    });
    step2.querySelector('[data-edit]').addEventListener('click', () => { step2.classList.add('hidden'); step1.classList.remove('hidden'); requestAnimationFrame(() => { if (!drawn) sizePad(); }); });

    // page stage
    const stage = step2.querySelector('.stage');
    const stageImg = stage.querySelector('img');
    let pageAspect = 1; // width / height
    const pageCache = new Map();
    async function showPage(n) {
      current = n;
      step2.querySelector('[data-pn]').textContent = `${n} / ${total}`;
      step2.querySelector('[data-prev]').disabled = n <= 1;
      step2.querySelector('[data-next]').disabled = n >= total;
      if (!pageCache.has(n)) {
        busy(true);
        try {
          const { canvas, width, height } = await renderPage(js, n, { width: Math.min(1400, Math.max(600, stage.parentElement.clientWidth * (window.devicePixelRatio || 1))) });
          pageCache.set(n, { url: canvas.toDataURL('image/jpeg', 0.85), aspect: width / height });
        } finally { busy(false); }
      }
      const pc = pageCache.get(n);
      pageAspect = pc.aspect;
      stageImg.src = pc.url;
      drawPlacements();
    }
    function drawPlacements() {
      stage.querySelectorAll('.placed').forEach(n => n.remove());
      placements.filter(p => p.page === current).forEach(p => {
        const el = h(`<div class="placed"><img src="${sig.url}" alt=""><button class="x" type="button">×</button><span class="rs"></span></div>`);
        const layout = () => {
          const hFrac = p.w * pageAspect / sig.aspect;
          el.style.left = p.x * 100 + '%'; el.style.top = p.y * 100 + '%';
          el.style.width = p.w * 100 + '%'; el.style.height = hFrac * 100 + '%';
        };
        layout();
        el.querySelector('.x').addEventListener('click', e => { e.stopPropagation(); placements.splice(placements.indexOf(p), 1); drawPlacements(); });
        el.querySelector('.x').addEventListener('pointerdown', e => e.stopPropagation());
        // move
        el.addEventListener('pointerdown', e => {
          if (e.target.classList.contains('rs') || e.target.classList.contains('x')) return;
          e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId);
          const r = stage.getBoundingClientRect(); const sx = e.clientX, sy = e.clientY, ox = p.x, oy = p.y;
          const mv = ev => {
            const hFrac = p.w * pageAspect / sig.aspect;
            p.x = Math.min(1 - p.w, Math.max(0, ox + (ev.clientX - sx) / r.width));
            p.y = Math.min(1 - hFrac, Math.max(0, oy + (ev.clientY - sy) / r.height)); layout();
          };
          const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
          el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        });
        // resize
        const rs = el.querySelector('.rs');
        rs.addEventListener('pointerdown', e => {
          e.preventDefault(); e.stopPropagation(); rs.setPointerCapture(e.pointerId);
          const r = stage.getBoundingClientRect(); const sx = e.clientX, ow = p.w;
          const mv = ev => { p.w = Math.min(1 - p.x, Math.max(0.04, ow + (ev.clientX - sx) / r.width)); layout(); };
          const up = () => { rs.removeEventListener('pointermove', mv); rs.removeEventListener('pointerup', up); rs.removeEventListener('pointercancel', up); };
          rs.addEventListener('pointermove', mv); rs.addEventListener('pointerup', up); rs.addEventListener('pointercancel', up);
        });
        stage.appendChild(el);
      });
    }
    function addAt(fx, fy) {
      const w = 0.28; const hFrac = w * pageAspect / sig.aspect;
      placements.push({ page: current, w, x: Math.min(1 - w, Math.max(0, fx - w / 2)), y: Math.min(1 - hFrac, Math.max(0, fy - hFrac / 2)) });
      drawPlacements();
    }
    stage.addEventListener('click', e => {
      if (e.target !== stageImg) return;
      const r = stage.getBoundingClientRect();
      addAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
    step2.querySelector('[data-here]').addEventListener('click', () => addAt(0.7, 0.85));
    step2.querySelector('[data-prev]').addEventListener('click', () => showPage(current - 1));
    step2.querySelector('[data-next]').addEventListener('click', () => showPage(current + 1));
    step2.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      if (!placements.length) throw new Error(t('noPlacements'));
      const doc = await loadLib(bytes);
      const img = await embedCanvasPng(doc, sig.canvas);
      const pages = doc.getPages();
      for (const p of placements) {
        const page = pages[p.page - 1]; const box = visualBox(page);
        const w = p.w * box.vw, hh = w / sig.aspect;
        const cx = p.x * box.vw + w / 2, cy = box.vh - p.y * box.vh - hh / 2;
        drawImageVisual(page, box, img, cx, cy, w, hh);
      }
      await showResult(v, [{ name: baseName(file.name) + '-signed.pdf', data: await doc.save() }]);
    }));
  });
  return v;
}

/* ---------------- lazy-loaded engines ---------------- */
const libUrl = p => new URL('lib/' + p, location.href).href;
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src;
    s.onload = res; s.onerror = () => rej(new Error(t('loadFailed')));
    document.head.appendChild(s);
  });
}

let qpdfFactory = null;
/** Run qpdf (compiled to WebAssembly) on one input file. Returns { rc, out, errs }. */
async function runQpdf(input, args) {
  if (!qpdfFactory) { await loadScript(libUrl('qpdf/qpdf.js')); qpdfFactory = window.Module; }
  const errs = [];
  const q = await qpdfFactory({ locateFile: f => libUrl('qpdf/' + f), print: () => {}, printErr: m => errs.push(m) });
  q.FS.writeFile('/in.pdf', input);
  let rc;
  try { rc = q.callMain(args.map(a => a === '@in' ? '/in.pdf' : a === '@out' ? '/out.pdf' : a)); }
  catch (e) { rc = e && typeof e.status === 'number' ? e.status : 2; if (!(e && typeof e.status === 'number')) errs.push(String(e && e.message || e)); }
  let out = null; try { out = q.FS.readFile('/out.pdf'); } catch {}
  // qpdf exit codes: 0 = ok, 3 = ok with warnings, 2 = error
  return { rc, out: rc === 2 ? null : out, errs: errs.join('\n') };
}

/** Is this PDF locked? 'open' = needs a password to open, 'restricted' = opens but has edit restrictions, null = not protected. */
async function lockState(bytes) {
  try { const d = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; d.destroy(); }
  catch (e) { if (e && e.name === 'PasswordException') return 'open'; throw new Error(friendlyError(e)); }
  try { await PDFDocument.load(bytes); return null; }
  catch (e) { if (/encrypt/i.test(String(e && e.message))) return 'restricted'; throw new Error(friendlyError(e)); }
}

function pwField(name, label) {
  return `<label class="field"><span>${esc(label)}</span><input type="password" name="${name}" autocomplete="new-password" dir="ltr"></label>`;
}
function wireShowPw(root) {
  const cb = root.querySelector('[name=showpw]');
  cb?.addEventListener('change', () => root.querySelectorAll('input[type=password],input[data-pw]').forEach(i => { i.dataset.pw = 1; i.type = cb.checked ? 'text' : 'password'; }));
}

/* Protect */
function toolProtect() {
  const v = toolShell('protect');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const state = await lockState(bytes);
    if (state) { body.appendChild(h(`<p class="warn">${esc(t('alreadyLocked'))}</p>`)); return; }
    const opts = h(`<div>
        <div class="opts">${pwField('pw', t('password'))}${pwField('pw2', t('passwordAgain'))}</div>
        <label class="check" style="margin-top:10px"><input type="checkbox" name="showpw"> ${esc(t('showPw'))}</label>
        <p class="hint">${esc(t('protectHint'))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('protectBtn'))}</button></div></div>`);
    wireShowPw(opts);
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const pw = opts.querySelector('[name=pw]').value, pw2 = opts.querySelector('[name=pw2]').value;
      if (!pw) throw new Error(t('pwEmpty'));
      if (pw !== pw2) throw new Error(t('pwMismatch'));
      const r = await runQpdf(bytes, ['--encrypt', `--user-password=${pw}`, `--owner-password=${pw}`, '--bits=256', '--', '@in', '@out']);
      if (!r.out) throw new Error(t('genericError', { msg: r.errs || 'qpdf' }));
      await showResult(v, [{ name: baseName(file.name) + '-protected.pdf', data: r.out }]);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Unlock */
function toolUnlock() {
  const v = toolShell('unlock');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const state = await lockState(bytes);
    if (!state) { body.appendChild(h(`<p class="hint">${esc(t('notLocked'))}</p>`)); return; }
    const opts = h(`<div>
        ${state === 'open'
          ? `<p class="hint">${esc(t('needsPw'))}</p><div class="opts">${pwField('pw', t('password'))}</div>
             <label class="check" style="margin-top:10px"><input type="checkbox" name="showpw"> ${esc(t('showPw'))}</label>`
          : `<p class="hint">${esc(t('restrictedOnly'))}</p>`}
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('unlockBtn'))}</button></div></div>`);
    wireShowPw(opts);
    const go = () => run(v, async () => {
      const pw = opts.querySelector('[name=pw]')?.value ?? '';
      if (state === 'open' && !pw) throw new Error(t('pwEmpty'));
      const r = await runQpdf(bytes, [`--password=${pw}`, '--decrypt', '@in', '@out']);
      if (!r.out) throw new Error(state === 'open' || /password/i.test(r.errs) ? t('wrongPw') : t('genericError', { msg: r.errs || 'qpdf' }));
      await showResult(v, [{ name: baseName(file.name) + '-unlocked.pdf', data: r.out }]);
    });
    opts.querySelector('[data-go]').addEventListener('click', go);
    opts.querySelector('[name=pw]')?.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    body.appendChild(opts);
  });
  return v;
}

/* OCR */
let tesseractLoaded = null;
const OCR_LANGS = [['ara', 'العربية'], ['eng', 'English'], ['fas', 'فارسی'], ['kmr', 'Kurdî (Kurmancî)'], ['tur', 'Türkçe'], ['fra', 'Français']];
function ocrChosen() { try { const v = (localStorage.getItem('ocrLangs') || '').split('+').filter(k => OCR_LANGS.some(x => x[0] === k)); if (v.length) return v; } catch {} return ['ara', 'eng']; }
function toolOcr() {
  const v = toolShell('ocr');
  const body = v.querySelector('.body');
  const accept = 'application/pdf,.pdf,image/*';
  body.appendChild(dropZone({ accept, multiple: true, label: t('chooseOcr'), onFiles: async files => {
    const pdf = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const imgs = pdf ? [] : files.filter(f => f.type.startsWith('image/'));
    if (!pdf && !imgs.length) return;
    let bytes = null, js = null;
    await run(v, async () => {
      if (pdf) {
        bytes = await readBytes(pdf);
        if (await lockState(bytes)) throw new Error(t('encrypted'));
        js = await loadJs(bytes);
      }
    });
    if (pdf && !js) return;
    const count = js ? js.numPages : imgs.length;
    body.innerHTML = '';
    const list = h(`<div class="file-list" style="margin:0"><li style="list-style:none"><span class="name">${esc(pdf ? pdf.name : imgs.map(f => f.name).join(', '))}</span>
        <span class="meta">${esc(t('pages', { n: count }))}</span><button class="btn small" data-change>${esc(t('change'))}</button></li></div>`);
    list.querySelector('[data-change]').addEventListener('click', () => route(true));
    const opts = h(`<div>
        <div class="field" style="margin-top:14px"><span>${esc(t('ocrLangs'))}</span>
          <div class="seg">${OCR_LANGS.map(([k, label]) => `<label><input type="checkbox" name="lang_${k}" ${ocrChosen().includes(k) ? 'checked' : ''}>${label}</label>`).join('')}</div>
          <p class="hint">${esc(t('ocrKurdish'))}</p></div>
        ${js ? `<label class="check" style="margin-top:12px"><input type="checkbox" name="skipText" checked> ${esc(t('ocrSkip'))}</label>` : ''}
        <div class="field" style="margin-top:12px"><span>${esc(t('ocrOutput'))}</span>
          ${seg('out', [['pdf', t('ocrSearchable')], ['txt', t('ocrText')]], 'pdf')}</div>
        <p class="hint">${esc(t('ocrHint'))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('ocrBtn'))}</button></div></div>`);
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const langs = OCR_LANGS.map(x => x[0]).filter(l => opts.querySelector(`[name=lang_${l}]`).checked);
      if (!langs.length) throw new Error(t('ocrPickLang'));
      try { localStorage.setItem('ocrLangs', langs.join('+')); } catch {}
      const skipText = !!opts.querySelector('[name=skipText]')?.checked;
      const wantPdf = val(opts, 'out') === 'pdf';
      await progress(t('ocrLoading'));
      if (!tesseractLoaded) tesseractLoaded = loadScript(libUrl('tesseract/tesseract.min.js'));
      await tesseractLoaded;
      let pageNo = 0;
      const worker = await window.Tesseract.createWorker(langs, 1, {
        workerPath: libUrl('tesseract/worker.min.js'),
        corePath: libUrl('tesseract/'),
        workerBlobURL: false, // load the worker from our own files so it also works offline
        langPath: libUrl('tessdata'),
        gzip: true,
        logger: m => {
          if (m.status === 'recognizing text' && pageNo) busyText.textContent = `${t('ocrPage', { n: pageNo, total: count })} ${Math.round((m.progress || 0) * 100)}%`;
          else if (/load/i.test(m.status || '')) busyText.textContent = t('ocrLoading') + (m.progress ? ` ${Math.round(m.progress * 100)}%` : '');
        },
      });
      try {
        const out = wantPdf ? (js ? await loadLib(bytes) : await PDFDocument.create()) : null;
        const outPages = out && js ? out.getPages() : null;
        const texts = [];
        for (let i = 0; i < count; i++) {
          pageNo = i + 1;
          busyText.textContent = t('ocrPage', { n: pageNo, total: count });
          if (js && skipText) {
            // pages that already have real text are kept as they are
            const tc = await (await js.getPage(i + 1)).getTextContent();
            const existing = tc.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('');
            if (existing.replace(/\s/g, '').length > 25) { texts.push(existing); continue; }
          }
          let canvas, vw, vh;
          if (js) { const r = await renderPage(js, i + 1, { scale: 300 / 72, maxSide: 3500 }); canvas = r.canvas; vw = r.width; vh = r.height; }
          else { canvas = await imageToCanvas(imgs[i], 3500); vw = 595.28; vh = vw * canvas.height / canvas.width; }
          const { data } = await worker.recognize(canvas, { pdfTextOnly: true }, { text: true, pdf: wantPdf });
          texts.push(data.text || '');
          if (wantPdf) {
            const [layer] = await out.embedPdf(new Uint8Array(data.pdf));
            let page;
            if (js) page = outPages[i];
            else {
              const c2 = canvas; const ctx = c2.getContext('2d');
              ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c2.width, c2.height);
              const jpg = await out.embedJpg(new Uint8Array(await (await canvasBlob(c2, 'image/jpeg', 0.85)).arrayBuffer()));
              page = out.addPage([vw, vh]);
              page.drawImage(jpg, { x: 0, y: 0, width: vw, height: vh });
            }
            const box = visualBox(page);
            drawImageVisual(page, box, layer, box.vw / 2, box.vh / 2, box.vw, box.vh);
          }
          canvas.width = canvas.height = 0;
        }
        const name = pdf ? baseName(pdf.name) : (imgs.length === 1 ? baseName(imgs[0].name) : 'scan');
        const allText = texts.map((tx, i) => (count > 1 ? `--- ${t('page', { n: i + 1 })} ---\n` : '') + tx.trim()).join('\n\n');
        const textBox = `<label class="field" style="margin-top:10px"><span>${esc(t('ocrFound'))}</span><textarea rows="8" readonly dir="auto" style="width:100%">${esc(allText)}</textarea></label>
          <div class="btn-row"><button class="btn small" data-copy>${esc(t('copyText'))}</button></div>`;
        if (wantPdf) await showResult(v, [{ name: name + '-ocr.pdf', data: await out.save() }], textBox);
        else await showResult(v, [{ name: name + '.txt', data: new Blob(['﻿' + allText], { type: 'text/plain;charset=utf-8' }), type: 'text/plain' }], textBox);
        const ta = v.querySelector('.result textarea');
        v.querySelector('.result [data-copy]')?.addEventListener('click', e => {
          navigator.clipboard?.writeText(ta.value).then(() => { e.target.textContent = t('copied'); }).catch(() => { ta.select(); });
        });
      } finally { await worker.terminate(); }
    }));
    body.appendChild(list); body.appendChild(opts);
  } }));
  return v;
}

/* Edit: add text and white-out boxes */
/* Edit PDF: a full editor. Add or change text, draw, highlight, shapes, comments, images,
   and pick up existing text and pictures to change, move or delete them.
   Every item lives in "visual page" fractions (top-left origin, as the page is shown). */
const edIc = p => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ED_TOOLS = {
  select: edIc('<path d="m5 3 6 17 2.2-7.2L20 11z"/>'),
  retext: edIc('<path d="M4 7V4h12v3M10 4v13M8 17h4"/><path d="m15 20 5-5 2 2-5 5h-2z"/>'),
  text: edIc('<path d="M4 7V4h16v3M12 4v16M9 20h6"/>'),
  pen: edIc('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  marker: edIc('<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>'),
  hilite: edIc('<rect x="3" y="8" width="18" height="8" rx="1" fill="currentColor" opacity=".3"/><path d="M7 12h10M3 20h18"/>'),
  rect: edIc('<rect x="4" y="5" width="16" height="14" rx="1"/>'),
  ellipse: edIc('<ellipse cx="12" cy="12" rx="9" ry="7"/>'),
  arrow: edIc('<path d="M5 19 19 5"/><path d="M10 5h9v9"/>'),
  note: edIc('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 8h8M8 12h5"/>'),
  image: edIc('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'),
  imgsel: edIc('<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><path d="M12 8v8M8 12h8"/>'),
  cover: edIc('<rect x="3" y="6" width="18" height="12" rx="1" fill="currentColor" opacity=".3"/><rect x="3" y="6" width="18" height="12" rx="1"/>'),
};
const ED_UNDO = edIc('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>');
const ED_FONTS = {
  sans: ['Helvetica, Arial, sans-serif', 'Helvetica', 'HelveticaBold'],
  serif: ["'Times New Roman', Times, serif", 'TimesRoman', 'TimesRomanBold'],
  mono: ["'Courier New', Courier, monospace", 'Courier', 'CourierBold'],
};
const ED_DRAG = ['pen', 'marker', 'hilite', 'rect', 'ellipse', 'arrow', 'cover'];
/** Which settings each kind of item has. */
const ED_FIELDS = { text: ['text', 'color', 'size', 'font', 'bold'], note: ['text'], pen: ['color', 'width'], marker: ['color', 'width'], rect: ['color', 'width'], ellipse: ['color', 'width'], arrow: ['color', 'width'], hilite: ['color'], cover: ['color'], image: [] };

/** Text layout in points (shared by the preview and the saved file). */
function edLayout(it) {
  const c = edLayout.ctx || (edLayout.ctx = document.createElement('canvas').getContext('2d'));
  c.font = `${it.bold ? '700' : '400'} ${it.size}px ${ED_FONTS[it.font || 'sans'][0]}`;
  const lines = String(it.text || ' ').split(/\r?\n/);
  const pad = it.size * 0.1, lh = it.size * 1.25;
  const widths = lines.map(l => c.measureText(l).width);
  const firstStrong = String(it.text).match(/[A-Za-zÀ-ɏ֐-ࣿיִ-﻿]/);
  return { lines, widths, pad, lh, w: Math.max(it.size * 0.6, Math.max(...widths) + pad * 2), h: (lines.length - 1) * lh + it.size * 1.2, rtl: !!(firstStrong && hasArabic(firstStrong[0])) };
}
function edTextCanvas(it, scale) {
  const L = edLayout(it);
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(L.w * scale)); c.height = Math.max(2, Math.ceil(L.h * scale));
  const ctx = c.getContext('2d');
  ctx.font = `${it.bold ? '700' : '400'} ${it.size * scale}px ${ED_FONTS[it.font || 'sans'][0]}`;
  ctx.fillStyle = it.color; ctx.textBaseline = 'alphabetic';
  ctx.direction = L.rtl ? 'rtl' : 'ltr'; ctx.textAlign = L.rtl ? 'right' : 'left';
  L.lines.forEach((l, i) => ctx.fillText(l, (L.rtl ? L.w - L.pad : L.pad) * scale, (it.size * 0.92 + i * L.lh) * scale));
  return c;
}
/** Arrow head triangle for a line from S to E (any point space). */
function edArrowHead(S, E, lw) {
  const dx = E[0] - S[0], dy = E[1] - S[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const hl = Math.max(8, lw * 4), hw = hl * 0.55;
  const B = [E[0] - ux * hl, E[1] - uy * hl];
  return { tip: E, a: [B[0] - uy * hw, B[1] + ux * hw], b: [B[0] + uy * hw, B[1] - ux * hw], base: B };
}
/** Background colour around a rectangle and the strongest ink colour inside it, from a rendered page. */
function edSample(canvas, vw, r) {
  const s = canvas.width / vw, ctx = canvas.getContext('2d');
  const x0 = Math.max(0, Math.floor(r.x * s) - 2), y0 = Math.max(0, Math.floor(r.y * s) - 2);
  const x1 = Math.min(canvas.width, Math.ceil((r.x + r.w) * s) + 2), y1 = Math.min(canvas.height, Math.ceil((r.y + r.h) * s) + 2);
  const W = x1 - x0, H = y1 - y0;
  if (W < 1 || H < 1) return { bg: '#ffffff', fg: '#000000' };
  const d = ctx.getImageData(x0, y0, W, H).data;
  const counts = new Map(); let best = null, bestN = 0;
  const px = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) { const p = px(x, y), k = p.map(v => v >> 4).join(); const n = (counts.get(k) || 0) + 1; counts.set(k, n); if (n > bestN) { bestN = n; best = p; } }
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) { const p = px(x, y), k = p.map(v => v >> 4).join(); const n = (counts.get(k) || 0) + 1; counts.set(k, n); if (n > bestN) { bestN = n; best = p; } }
  let fg = [0, 0, 0], far = -1;
  for (let i = 0; i < d.length; i += 4) { const dist = Math.abs(d[i] - best[0]) + Math.abs(d[i + 1] - best[1]) + Math.abs(d[i + 2] - best[2]); if (dist > far) { far = dist; fg = [d[i], d[i + 1], d[i + 2]]; } }
  const hex = p => '#' + p.map(v => v.toString(16).padStart(2, '0')).join('');
  return { bg: hex(best), fg: far < 80 ? '#000000' : hex(fg) };
}
/** Find lines of text and pictures on a page (in points, top-left origin). */
async function edAnalyse(js, n, gapK = 1.2) {
  const page = await js.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const U = pdfjsLib.Util, OPS = pdfjsLib.OPS;
  const ops = await page.getOperatorList();
  // pictures: follow the transformation matrix through the drawing commands
  const imgs = []; let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
  const paint = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintJpegXObject].filter(x => x !== undefined));
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], a = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = U.transform(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (a && a[0]) ctm = U.transform(ctm, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (paint.has(fn)) {
      const m = U.transform(vp.transform, ctm);
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const r = { x: Math.max(0, Math.min(...xs)), y: Math.max(0, Math.min(...ys)) };
      r.w = Math.min(vp.width, Math.max(...xs)) - r.x; r.h = Math.min(vp.height, Math.max(...ys)) - r.y;
      const area = r.w * r.h / (vp.width * vp.height);
      if (r.w > 6 && r.h > 6 && area < 0.85) imgs.push(r);
    }
  }
  // text: join pieces that sit on the same line next to each other
  const tc = await page.getTextContent();
  const runs = [];
  let cur = null;
  for (const item of tc.items) {
    if (typeof item.str !== 'string') continue;
    const tx = U.transform(vp.transform, item.transform);
    const size = Math.hypot(tx[2], tx[3]);
    if (!(tx[0] > 0) || Math.abs(tx[1]) > 0.05 * tx[0] || size < 2) { cur = null; continue; }
    const left = tx[4], right = left + item.width * vp.scale, base = tx[5];
    if (!item.str.trim()) { if (cur) cur.text += ' '; continue; }
    let font = 'sans', bold = false;
    try { const f = page.commonObjs.get(item.fontName); const nm = String(f.name || ''); bold = !!f.bold || /bold|black|heavy|semibold|demi/i.test(nm); font = /courier|mono/i.test(nm) ? 'mono' : (/times|serif|georgia|garamond|cambria|roman|minion|book/i.test(nm) && !/sans/i.test(nm)) ? 'serif' : 'sans'; } catch {}
    if (!font || tc.styles[item.fontName]?.fontFamily === 'monospace') font = 'mono';
    if (cur && Math.abs(cur.base - base) < size * 0.3 && Math.abs(cur.size - size) < size * 0.35 && left - cur.right < size * gapK && left - cur.right > -size * 0.6) {
      if (left - cur.right > size * 0.15 && !cur.text.endsWith(' ')) cur.text += ' ';
      cur.text += item.str; cur.right = Math.max(cur.right, right);
    } else if (cur && Math.abs(cur.base - base) < size * 0.3 && cur.left - right < size * gapK && cur.left - right > -size * 0.6) {
      cur.text = item.str + (cur.left - right > size * 0.15 ? ' ' : '') + cur.text; cur.left = Math.min(cur.left, left); // right-to-left text
    } else {
      cur = { text: item.str, left, right, base, size, font, bold };
      runs.push(cur);
    }
  }
  runs.forEach(r => { r.text = r.text.replace(/\s+/g, ' ').trim(); });
  page.cleanup();
  return { runs: runs.filter(r => r.text && r.right > r.left), imgs, vw: vp.width, vh: vp.height };
}

function toolEdit() {
  const v = toolShell('edit');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const total = js.numPages;
    let items = [], selected = null, tool = 'text', current = 1, vw = 1, vh = 1;
    const undo = [];
    const cfg = {
      text: { color: '#000000', size: 14, font: 'sans', bold: false }, note: {},
      pen: { color: '#1d4ed8', lw: 2 }, marker: { color: '#ffd400', lw: 14 }, hilite: { color: '#ffd400' },
      rect: { color: '#e11d48', lw: 2 }, ellipse: { color: '#e11d48', lw: 2 }, arrow: { color: '#e11d48', lw: 2 }, cover: { color: '#ffffff' }, image: {},
    };
    const ui = h(`<div class="editor" style="margin-top:14px">
        <div class="ed-bar" role="toolbar">
          ${Object.keys(ED_TOOLS).map(k => `<button type="button" class="ed-tool" data-tool="${k}" title="${esc(t('ed_' + k))}">${ED_TOOLS[k]}<span>${esc(t('ed_' + k))}</span></button>`).join('')}
          <button type="button" class="ed-tool" data-undo title="${esc(t('edUndo'))}" disabled>${ED_UNDO}<span>${esc(t('edUndo'))}</span></button>
        </div>
        <p class="hint" data-hint style="margin:10px 0 0"></p>
        <div class="ed-props">
          <label class="field" data-f="text" style="grid-column:1/-1"><span>${esc(t('yourText'))}</span><textarea name="etext" rows="2" dir="auto"></textarea></label>
          <label class="field" data-f="color"><span>${esc(t('color'))}</span><input type="color" name="ecolor"></label>
          <label class="field" data-f="size"><span>${esc(t('fontSize'))}</span><input type="number" name="esize" min="4" max="200"></label>
          <label class="field" data-f="width"><span>${esc(t('edWidth'))}</span><input type="range" name="ewidth" min="1" max="30"></label>
          <div class="field" data-f="font"><span>${esc(t('edFont'))}</span>${seg('efont', [['sans', t('edSans')], ['serif', t('edSerif')], ['mono', t('edMono')]], 'sans')}</div>
          <label class="check" data-f="bold"><input type="checkbox" name="ebold"> ${esc(t('edBold'))}</label>
          <div data-f="del"><button type="button" class="btn small" data-del>${esc(t('edDelete'))}</button></div>
        </div>
        ${pagerHtml()}
        <input type="file" accept="image/*" hidden data-imgpick>
        <div class="btn-row" style="justify-content:center"><button class="btn primary" data-save>${esc(t('save'))}</button></div>
      </div>`);
    body.appendChild(ui);
    const stage = ui.querySelector('.stage'), stageImg = stage.querySelector('img');
    const F = n => ui.querySelector(`[name=${n}]`);
    const hint = ui.querySelector('[data-hint]');

    /* ---- undo ---- */
    const clone = list => list.map(i => ({ ...i, pts: i.pts && i.pts.map(p => p.slice()) }));
    const key = list => JSON.stringify(list, (k, x) => (k === 'src' || k === 'bytes' ? undefined : x));
    function snap() {
      const k = key(items);
      if (undo.length && undo[undo.length - 1].k === k) return;
      undo.push({ k, items: clone(items) }); if (undo.length > 60) undo.shift();
      ui.querySelector('[data-undo]').disabled = false;
    }
    function doUndo() {
      const now = key(items);
      while (undo.length && undo[undo.length - 1].k === now) undo.pop();
      const s = undo.pop(); if (!s) return;
      items = clone(s.items); selected = null; ui.querySelector('[data-undo]').disabled = !undo.length;
      drawAll(); syncProps();
    }

    /* ---- settings panel ---- */
    const kindOf = it => it.tool;
    function syncProps() {
      const k = selected ? kindOf(selected) : tool;
      const fields = ED_FIELDS[k] || [];
      const c = selected || cfg[k] || {};
      ui.querySelectorAll('.ed-props [data-f]').forEach(n => n.classList.toggle('hidden', n.dataset.f === 'del' ? !selected : !fields.includes(n.dataset.f)));
      if (c.color) F('ecolor').value = c.color;
      if (c.size) F('esize').value = Math.round(c.size);
      if (c.lw) F('ewidth').value = c.lw;
      if (c.font) ui.querySelector(`[name=efont][value=${c.font}]`).checked = true;
      F('ebold').checked = !!c.bold;
      F('etext').value = selected && (k === 'text' || k === 'note') ? selected.text : '';
      F('etext').placeholder = k === 'note' ? t('edNoteHolder') : t('sampleText');
      ui.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
      hint.textContent = t('edHint_' + tool);
      stage.classList.toggle('drawing', ED_DRAG.includes(tool));
      stage.style.touchAction = ED_DRAG.includes(tool) ? 'none' : '';
    }
    const setProp = (p, value) => {
      const k = selected ? kindOf(selected) : tool;
      if (cfg[k]) cfg[k][p] = value;
      if (selected) { selected[p] = value; drawAll(); }
    };
    ui.querySelector('.ed-props').addEventListener('focusin', () => { if (selected) snap(); });
    ui.querySelector('.ed-props').addEventListener('pointerdown', () => { if (selected) snap(); });
    F('ecolor').addEventListener('input', () => setProp('color', F('ecolor').value));
    F('esize').addEventListener('input', () => setProp('size', Math.min(200, Math.max(4, +F('esize').value || 14))));
    F('ewidth').addEventListener('input', () => setProp('lw', +F('ewidth').value));
    ui.querySelectorAll('[name=efont]').forEach(r => r.addEventListener('change', () => setProp('font', r.value)));
    F('ebold').addEventListener('change', () => setProp('bold', F('ebold').checked));
    F('etext').addEventListener('input', () => { if (selected && (selected.tool === 'text' || selected.tool === 'note')) { selected.text = F('etext').value; drawAll(); } });
    ui.querySelector('[data-del]').addEventListener('click', () => removeItem(selected));
    function removeItem(it) {
      if (!it) return; snap();
      items.splice(items.indexOf(it), 1); if (selected === it) selected = null;
      drawAll(); syncProps();
    }

    ui.querySelector('.ed-bar').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-undo')) { doUndo(); return; }
      tool = b.dataset.tool; selected = null;
      syncProps(); drawAll();
      if (tool === 'image') { pickAt = null; imgPick.click(); }
    });

    /* ---- pages ---- */
    const cache = new Map(), found = new Map();
    async function showPage(n) {
      current = n; selected = null;
      ui.querySelector('[data-pn]').textContent = `${n} / ${total}`;
      ui.querySelector('[data-prev]').disabled = n <= 1;
      ui.querySelector('[data-next]').disabled = n >= total;
      if (!cache.has(n)) {
        busy(true);
        try {
          const r = await renderPage(js, n, { width: Math.min(1600, Math.max(700, stage.parentElement.clientWidth * (window.devicePixelRatio || 1))) });
          cache.set(n, { canvas: r.canvas, url: r.canvas.toDataURL('image/jpeg', 0.85), w: r.width, h: r.height });
          for (const k of cache.keys()) if (cache.size > 6 && k !== n) cache.delete(k); // keep memory low on phones
        } finally { busy(false); }
      }
      const c = cache.get(n); vw = c.w; vh = c.h; stageImg.src = c.url;
      await new Promise(r => { if (stageImg.complete) r(); else stageImg.onload = r; });
      drawAll(); syncProps();
    }
    async function analysis(n) {
      if (!found.has(n)) { busy(true, t('edFinding')); try { found.set(n, await edAnalyse(js, n)); } finally { busy(false); } }
      return found.get(n);
    }

    /* ---- drawing items on screen ---- */
    const ptPx = () => stage.getBoundingClientRect().width / vw; // screen pixels per point
    function svgFor(it) {
      const W = it.w * vw, H = it.h * vh, lw = it.lw || 2;
      const P = ([u, v]) => [u * W, v * H];
      let inner = '';
      if (it.tool === 'pen' || it.tool === 'marker') inner = `<polyline points="${it.pts.map(p => P(p).join(',')).join(' ')}" fill="none" stroke="${it.color}" stroke-width="${lw}" stroke-linecap="round" stroke-linejoin="round"/>`;
      else if (it.tool === 'arrow') {
        const S = P(it.pts[0]), E = P(it.pts[1]), a = edArrowHead(S, E, lw);
        inner = `<line x1="${S[0]}" y1="${S[1]}" x2="${a.base[0]}" y2="${a.base[1]}" stroke="${it.color}" stroke-width="${lw}" stroke-linecap="round"/><polygon points="${[a.tip, a.a, a.b].map(p => p.join(',')).join(' ')}" fill="${it.color}"/>`;
      }
      else if (it.tool === 'rect') inner = `<rect x="${lw / 2}" y="${lw / 2}" width="${Math.max(0, W - lw)}" height="${Math.max(0, H - lw)}" fill="none" stroke="${it.color}" stroke-width="${lw}"/>`;
      else if (it.tool === 'ellipse') inner = `<ellipse cx="${W / 2}" cy="${H / 2}" rx="${Math.max(0, W / 2 - lw / 2)}" ry="${Math.max(0, H / 2 - lw / 2)}" fill="none" stroke="${it.color}" stroke-width="${lw}"/>`;
      return `<svg class="ed-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${inner}</svg>`;
    }
    function layout(el, it) {
      if (it.tool === 'text') { const L = edLayout(it); it.w = L.w / vw; it.h = L.h / vh; }
      if (it.tool === 'note') { it.w = 22 / vw; it.h = 22 / vh; }
      el.style.left = it.x * 100 + '%'; el.style.top = it.y * 100 + '%';
      el.style.width = it.w * 100 + '%'; el.style.height = it.h * 100 + '%';
      const sig = JSON.stringify([it.text, it.size, it.color, it.font, it.bold, it.lw, it.w, it.h, it.pts]);
      if (el._sig === sig) return; el._sig = sig;
      if (it.tool === 'text') { el.querySelector('.ed-c').innerHTML = ''; const c = edTextCanvas(it, Math.max(2, ptPx() * (window.devicePixelRatio || 1))); c.style.cssText = 'width:100%;height:100%;display:block'; el.querySelector('.ed-c').appendChild(c); }
      else if (it.tool === 'hilite' || it.tool === 'cover') el.querySelector('.ed-c').style.background = it.color;
      else if (it.tool === 'image') { if (!el.querySelector('img')) el.querySelector('.ed-c').innerHTML = `<img alt="" src="${it.src}">`; }
      else if (it.tool === 'note') { el.title = it.text || ''; }
      else el.querySelector('.ed-c').innerHTML = svgFor(it);
    }
    function drawAll() {
      stage.querySelectorAll('.placed, .ed-hot').forEach(n => n.remove());
      for (const it of items.filter(i => i.page === current)) {
        const el = h(`<div class="placed ed-${it.tool}${it === selected ? ' sel' : ''}"><div class="ed-c"></div>${it.tool === 'note' ? edIc('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>') : ''}<button class="x" type="button" aria-label="${esc(t('edDelete'))}">×</button>${it.tool === 'note' ? '' : '<span class="rs"></span>'}</div>`);
        el._it = it; layout(el, it);
        const x = el.querySelector('.x');
        x.addEventListener('pointerdown', e => e.stopPropagation());
        x.addEventListener('click', e => { e.stopPropagation(); removeItem(it); });
        el.addEventListener('pointerdown', e => {
          if (e.target.classList.contains('rs') || e.target.classList.contains('x')) return;
          e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); select(it);
          const r = stage.getBoundingClientRect(); const sx = e.clientX, sy = e.clientY, ox = it.x, oy = it.y; let moved = false;
          const mv = ev => {
            if (!moved) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return; snap(); moved = true; }
            it.x = Math.min(1 - Math.min(it.w, 0.02), Math.max(-it.w + 0.02, ox + (ev.clientX - sx) / r.width));
            it.y = Math.min(1 - Math.min(it.h, 0.02), Math.max(-it.h + 0.02, oy + (ev.clientY - sy) / r.height)); layout(el, it);
          };
          const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
          el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        });
        const rs = el.querySelector('.rs');
        rs?.addEventListener('pointerdown', e => {
          e.preventDefault(); e.stopPropagation(); rs.setPointerCapture(e.pointerId); select(it); snap();
          const r = stage.getBoundingClientRect(); const sx = e.clientX, sy = e.clientY, ow = it.w, oh = it.h, os = it.size;
          const mv = ev => {
            const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
            if (it.tool === 'text') { it.size = Math.min(200, Math.max(4, os * (ow + dx) / ow)); F('esize').value = Math.round(it.size); }
            else if (it.tool === 'image') { it.w = Math.max(0.02, ow + dx); it.h = it.w * oh / ow; }
            else { it.w = Math.max(0.005, ow + dx); it.h = Math.max(0.005, oh + dy); }
            layout(el, it);
          };
          const up = () => { rs.removeEventListener('pointermove', mv); rs.removeEventListener('pointerup', up); rs.removeEventListener('pointercancel', up); };
          rs.addEventListener('pointermove', mv); rs.addEventListener('pointerup', up); rs.addEventListener('pointercancel', up);
        });
        stage.appendChild(el);
      }
      if (tool === 'retext' || tool === 'imgsel') drawHot();
    }
    async function drawHot() {
      const n = current, a = await analysis(n);
      if (n !== current || (tool !== 'retext' && tool !== 'imgsel')) return;
      stage.querySelectorAll('.ed-hot').forEach(x => x.remove());
      const used = new Set(items.filter(i => i.page === n && i.from).map(i => i.from));
      const list = tool === 'retext' ? a.runs.map((r, i) => ({ i, r: { x: r.left, y: r.base - r.size * 0.95, w: r.right - r.left, h: r.size * 1.2 }, run: r })) : a.imgs.map((r, i) => ({ i, r }));
      const pre = tool === 'retext' ? 't' : 'i';
      if (!list.length) hint.textContent = t(tool === 'retext' ? 'edNoText' : 'edNoImages');
      for (const o of list) {
        if (used.has(`${pre}${n}:${o.i}`)) continue;
        const el = h(`<div class="ed-hot ${pre === 't' ? 'txt' : 'pic'}"></div>`);
        placeRect(el, { x: o.r.x / a.vw, y: o.r.y / a.vh, w: o.r.w / a.vw, h: o.r.h / a.vh });
        el.addEventListener('click', e => { e.stopPropagation(); pre === 't' ? pickText(o, a) : pickImage(o, a); });
        stage.insertBefore(el, stage.querySelector('.placed'));
      }
    }
    function select(it) {
      selected = it;
      stage.querySelectorAll('.placed').forEach(n => n.classList.toggle('sel', n._it === it));
      syncProps();
    }

    /* ---- picking up existing text and pictures ---- */
    function pickText(o, a) {
      snap();
      const run = o.run, c = cache.get(current);
      const pad = 1.5;
      const coverR = { x: run.left - pad, y: run.base - run.size * 0.95 - pad, w: run.right - run.left + pad * 2, h: run.size * 1.25 + pad * 2 };
      const col = edSample(c.canvas, vw, { x: run.left, y: run.base - run.size * 0.8, w: run.right - run.left, h: run.size });
      const from = `t${current}:${o.i}`;
      items.push({ page: current, tool: 'cover', from, color: col.bg, x: coverR.x / vw, y: coverR.y / vh, w: coverR.w / vw, h: coverR.h / vh });
      const it = { page: current, tool: 'text', from, text: run.text, size: Math.round(run.size * 10) / 10, color: col.fg, font: run.font, bold: run.bold };
      const L = edLayout(it);
      it.x = (L.rtl ? run.right + L.pad - L.w : run.left - L.pad) / vw; it.y = (run.base - it.size * 0.92) / vh;
      items.push(it); selected = it; drawAll(); syncProps();
      F('etext').focus({ preventScroll: true }); F('etext').select();
    }
    async function pickImage(o) {
      snap();
      busy(true);
      try {
        const n = current, r = o.r, c = cache.get(n);
        const big = await renderPage(js, n, { scale: Math.min(4, 1600 / Math.max(r.w, r.h, 1)), maxSide: 5000 });
        const s = big.canvas.width / vw;
        const cut = document.createElement('canvas'); cut.width = Math.max(1, Math.round(r.w * s)); cut.height = Math.max(1, Math.round(r.h * s));
        cut.getContext('2d').drawImage(big.canvas, Math.round(r.x * s), Math.round(r.y * s), cut.width, cut.height, 0, 0, cut.width, cut.height);
        const blob = await canvasBlob(cut, 'image/jpeg', 0.92);
        const from = `i${n}:${o.i}`;
        const col = edSample(c.canvas, vw, { x: r.x - 3, y: r.y - 3, w: r.w + 6, h: r.h + 6 });
        items.push({ page: n, tool: 'cover', from, color: col.bg, x: (r.x - 1.5) / vw, y: (r.y - 1.5) / vh, w: (r.w + 3) / vw, h: (r.h + 3) / vh });
        const it = { page: n, tool: 'image', from, src: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'jpg', x: r.x / vw, y: r.y / vh, w: r.w / vw, h: r.h / vh };
        items.push(it); tool = 'select'; selected = it; drawAll(); syncProps();
      } finally { busy(false); }
    }

    /* ---- adding images ---- */
    const imgPick = ui.querySelector('[data-imgpick]'); let pickAt = null;
    imgPick.addEventListener('change', async () => {
      const f = imgPick.files[0]; imgPick.value = ''; if (!f) return;
      await run(v, async () => {
        const c = await imageToCanvas(f, 2000);
        const png = /png|gif|webp|svg/.test(f.type);
        const blob = await canvasBlob(c, png ? 'image/png' : 'image/jpeg', 0.9);
        snap();
        const w = Math.min(0.5, 0.5 * (c.width / c.height) * (vh / vw) * 0.8 + 0.1), hh = w * vw / vh * c.height / c.width;
        const at = pickAt || { x: 0.5, y: 0.4 };
        const it = { page: current, tool: 'image', src: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()), kind: png ? 'png' : 'jpg', w, h: hh, x: Math.max(0, Math.min(1 - w, at.x - w / 2)), y: Math.max(0, Math.min(1 - hh, at.y - hh / 2)) };
        items.push(it); tool = 'select'; selected = it; drawAll(); syncProps();
      });
    });

    /* ---- creating items with the pointer ---- */
    let temp = null;
    stage.addEventListener('pointerdown', e => {
      if (e.target !== stageImg && e.target !== stage) return;
      const r = stage.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      if (!ED_DRAG.includes(tool)) return; // taps are handled on click
      e.preventDefault(); stage.setPointerCapture(e.pointerId);
      if (selected) select(null);
      const c = cfg[tool]; const pts = [[fx, fy]];
      temp = h(`<svg class="ed-temp" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none"></svg>`); stage.appendChild(temp);
      const P = p => [p[0] * vw, p[1] * vh];
      const paintTemp = () => {
        const A = P(pts[0]), B = P(pts[pts.length - 1]);
        const x = Math.min(A[0], B[0]), y = Math.min(A[1], B[1]), w = Math.abs(A[0] - B[0]), hh = Math.abs(A[1] - B[1]);
        let s = '';
        if (tool === 'pen' || tool === 'marker') s = `<polyline points="${pts.map(p => P(p).join(',')).join(' ')}" fill="none" stroke="${c.color}" stroke-width="${c.lw}" stroke-linecap="round" stroke-linejoin="round" ${tool === 'marker' ? 'opacity=".45"' : ''}/>`;
        else if (tool === 'arrow') { const a = edArrowHead(A, B, c.lw); s = `<line x1="${A[0]}" y1="${A[1]}" x2="${a.base[0]}" y2="${a.base[1]}" stroke="${c.color}" stroke-width="${c.lw}" stroke-linecap="round"/><polygon points="${[a.tip, a.a, a.b].map(p => p.join(',')).join(' ')}" fill="${c.color}"/>`; }
        else if (tool === 'ellipse') s = `<ellipse cx="${x + w / 2}" cy="${y + hh / 2}" rx="${w / 2}" ry="${hh / 2}" fill="none" stroke="${c.color}" stroke-width="${c.lw}"/>`;
        else if (tool === 'rect') s = `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="none" stroke="${c.color}" stroke-width="${c.lw}"/>`;
        else s = `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${c.color}" ${tool === 'hilite' ? 'opacity=".45"' : 'stroke="#999" stroke-width="0.5"'}/>`;
        temp.innerHTML = s;
      };
      const mv = ev => {
        const p = [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))];
        if (tool === 'pen' || tool === 'marker') { const last = pts[pts.length - 1]; if (Math.hypot((p[0] - last[0]) * r.width, (p[1] - last[1]) * r.height) < 2) return; pts.push(p); }
        else pts[1] = p;
        paintTemp();
      };
      const up = () => {
        stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); stage.removeEventListener('pointercancel', up);
        temp.remove(); temp = null;
        finishDrag(pts, fx, fy);
      };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    });
    function finishDrag(pts, fx, fy) {
      const c = cfg[tool];
      const tap = pts.length < 2 || Math.hypot((pts[pts.length - 1][0] - pts[0][0]) * vw, (pts[pts.length - 1][1] - pts[0][1]) * vh) < 4;
      let it;
      if (tool === 'pen' || tool === 'marker') {
        if (pts.length < 2) pts.push([pts[0][0] + 0.5 / vw, pts[0][1] + 0.5 / vh]);
        const padX = (c.lw / 2 + 1) / vw, padY = (c.lw / 2 + 1) / vh;
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        const x = Math.min(...xs) - padX, y = Math.min(...ys) - padY, w = Math.max(...xs) - Math.min(...xs) + padX * 2, hh = Math.max(...ys) - Math.min(...ys) + padY * 2;
        it = { tool, color: c.color, lw: c.lw, x, y, w, h: hh, pts: pts.map(p => [(p[0] - x) / w, (p[1] - y) / hh]) };
      } else if (tool === 'arrow') {
        let [A, B] = [pts[0], pts[pts.length - 1]];
        if (tap) { A = [fx - 0.1, fy + 0.05]; B = [fx, fy]; }
        const padX = (c.lw * 3 + 2) / vw, padY = (c.lw * 3 + 2) / vh;
        const x = Math.min(A[0], B[0]) - padX, y = Math.min(A[1], B[1]) - padY, w = Math.abs(A[0] - B[0]) + padX * 2, hh = Math.abs(A[1] - B[1]) + padY * 2;
        it = { tool, color: c.color, lw: c.lw, x, y, w, h: hh, pts: [[(A[0] - x) / w, (A[1] - y) / hh], [(B[0] - x) / w, (B[1] - y) / hh]] };
      } else {
        let [A, B] = [pts[0], pts[pts.length - 1]];
        if (tap) { const dw = { hilite: 0.3, cover: 0.25 }[tool] || 0.2, dh = { hilite: 0.022, cover: 0.03 }[tool] || 0.1; A = [fx - dw / 2, fy - dh / 2]; B = [fx + dw / 2, fy + dh / 2]; }
        it = { tool, color: c.color, lw: c.lw, x: Math.min(A[0], B[0]), y: Math.min(A[1], B[1]), w: Math.max(0.005, Math.abs(A[0] - B[0])), h: Math.max(0.005, Math.abs(A[1] - B[1])) };
      }
      snap();
      it.page = current; items.push(it);
      selected = (tool === 'pen' || tool === 'marker') ? null : it;
      drawAll(); syncProps();
    }
    stage.addEventListener('click', e => {
      if (e.target !== stageImg) return;
      const r = stage.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      if (ED_DRAG.includes(tool)) return;
      if (selected) { select(null); return; }
      if (tool === 'text') {
        snap();
        const c = cfg.text;
        const it = { page: current, tool: 'text', text: F('etext').value.trim() ? F('etext').value : t('sampleText'), size: c.size, color: c.color, font: c.font, bold: c.bold };
        it.x = fx; it.y = Math.max(0, fy - it.size * 0.6 / vh);
        items.push(it); selected = it; drawAll(); syncProps();
        F('etext').focus({ preventScroll: true }); F('etext').select();
      } else if (tool === 'note') {
        snap();
        const it = { page: current, tool: 'note', text: '', x: Math.min(fx, 1 - 22 / vw), y: Math.min(fy, 1 - 22 / vh) };
        items.push(it); selected = it; drawAll(); syncProps();
        F('etext').focus({ preventScroll: true });
      } else if (tool === 'image') { pickAt = { x: fx, y: fy }; imgPick.click(); }
    });
    const onKey = e => {
      if (!ui.isConnected) { document.removeEventListener('keydown', onKey); return; }
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); doUndo(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !typing) { e.preventDefault(); removeItem(selected); }
      else if (e.key === 'Escape' && selected) select(null);
    };
    document.addEventListener('keydown', onKey);
    ui.querySelector('[data-prev]').addEventListener('click', () => showPage(current - 1));
    ui.querySelector('[data-next]').addEventListener('click', () => showPage(current + 1));

    /* ---- saving ---- */
    ui.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      const list = items.filter(it => !(it.tool === 'text' && !String(it.text).trim()));
      if (!list.length) throw new Error(t('editNothing'));
      const L = window.PDFLib;
      const doc = await loadLib(bytes);
      const pages = doc.getPages();
      const fonts = {}, gs = {};
      const font = async name => fonts[name] || (fonts[name] = await doc.embedFont(StandardFonts[name]));
      const gsName = (pi, op, bm) => {
        const k = `${pi}|${op}|${bm}`;
        if (!gs[k]) gs[k] = pages[pi].node.newExtGState('GS', doc.context.register(doc.context.obj({ Type: 'ExtGState', CA: op, ca: op, ...(bm ? { BM: bm } : {}) })));
        return gs[k];
      };
      for (const it of list) {
        const pi = it.page - 1, page = pages[pi], box = visualBox(page);
        // a point given in fractions of the item's box -> PDF user space
        const V = (u, w) => { const p = toUser(box, (it.x + u * it.w) * box.vw, box.vh - (it.y + w * it.h) * box.vh); return [p.x, p.y]; };
        const Vpt = ([X, Y]) => { const p = toUser(box, X, box.vh - Y); return [p.x, p.y]; }; // visual points (top-left origin)
        const col = hexToRgb(it.color || '#000000');
        const ops = [L.pushGraphicsState()];
        const rgbOps = () => [L.setStrokingRgbColor(col.red, col.green, col.blue), L.setFillingRgbColor(col.red, col.green, col.blue)];
        const poly = ptsUser => [L.moveTo(...ptsUser[0]), ...ptsUser.slice(1).map(p => L.lineTo(...p))];
        if (it.tool === 'pen' || it.tool === 'marker') {
          if (it.tool === 'marker') ops.push(L.setGraphicsState(gsName(pi, 0.45, 'Multiply')));
          ops.push(...rgbOps(), L.setLineWidth(it.lw), L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round), ...poly(it.pts.map(p => V(p[0], p[1]))), L.stroke());
        } else if (it.tool === 'arrow') {
          const S = [(it.x + it.pts[0][0] * it.w) * box.vw, (it.y + it.pts[0][1] * it.h) * box.vh], E = [(it.x + it.pts[1][0] * it.w) * box.vw, (it.y + it.pts[1][1] * it.h) * box.vh];
          const a = edArrowHead(S, E, it.lw);
          ops.push(...rgbOps(), L.setLineWidth(it.lw), L.setLineCap(L.LineCapStyle.Round), ...poly([Vpt(S), Vpt(a.base)]), L.stroke(), ...poly([Vpt(a.tip), Vpt(a.a), Vpt(a.b)]), L.closePath(), L.fill());
        } else if (it.tool === 'rect') {
          const i = it.lw / 2, iu = i / (it.w * box.vw), iv = i / (it.h * box.vh);
          ops.push(...rgbOps(), L.setLineWidth(it.lw), L.setLineJoin(L.LineJoinStyle.Miter), ...poly([V(iu, iv), V(1 - iu, iv), V(1 - iu, 1 - iv), V(iu, 1 - iv)]), L.closePath(), L.stroke());
        } else if (it.tool === 'ellipse') {
          const k = 0.5523 / 2, i = it.lw / 2, iu = i / (it.w * box.vw), iv = i / (it.h * box.vh);
          const rx = 0.5 - iu, ry = 0.5 - iv, E = (u, w) => V(0.5 + u * rx * 2, 0.5 + w * ry * 2); // u, w in -0.5..0.5
          ops.push(...rgbOps(), L.setLineWidth(it.lw), L.moveTo(...E(0.5, 0)),
            L.appendBezierCurve(...E(0.5, k), ...E(k, 0.5), ...E(0, 0.5)), L.appendBezierCurve(...E(-k, 0.5), ...E(-0.5, k), ...E(-0.5, 0)),
            L.appendBezierCurve(...E(-0.5, -k), ...E(-k, -0.5), ...E(0, -0.5)), L.appendBezierCurve(...E(k, -0.5), ...E(0.5, -k), ...E(0.5, 0)), L.closePath(), L.stroke());
        } else if (it.tool === 'hilite' || it.tool === 'cover') {
          if (it.tool === 'hilite') ops.push(L.setGraphicsState(gsName(pi, 0.45, 'Multiply')));
          ops.push(...rgbOps(), ...poly([V(0, 0), V(1, 0), V(1, 1), V(0, 1)]), L.closePath(), L.fill());
        }
        if (ops.length > 1) { ops.push(L.popGraphicsState()); page.pushOperators(...ops); continue; }
        if (it.tool === 'image') {
          const img = it.kind === 'png' ? await doc.embedPng(it.bytes) : await doc.embedJpg(it.bytes);
          const w = it.w * box.vw, hh = it.h * box.vh;
          drawImageVisual(page, box, img, it.x * box.vw + w / 2, box.vh - it.y * box.vh - hh / 2, w, hh);
        } else if (it.tool === 'text') {
          const lay = edLayout(it);
          const fname = ED_FONTS[it.font || 'sans'][it.bold ? 2 : 1];
          let f = null;
          if (!lay.rtl && !hasArabic(it.text)) { try { f = await font(fname); f.encodeText(it.text.replace(/\r?\n/g, '')); } catch { f = null; } }
          if (f) {
            // real, selectable text
            lay.lines.forEach((line, i) => {
              if (!line) return;
              const p = toUser(box, it.x * box.vw + lay.pad, box.vh - (it.y * box.vh + it.size * 0.92 + i * lay.lh));
              page.drawText(line, { x: p.x, y: p.y, size: it.size, font: f, color: col, rotate: degrees(box.rot) });
            });
          } else {
            // other languages (Arabic etc.) are drawn as a sharp picture of the text
            const c = edTextCanvas(it, 4);
            const img = await embedCanvasPng(doc, c);
            drawImageVisual(page, box, img, it.x * box.vw + lay.w / 2, box.vh - it.y * box.vh - lay.h / 2, lay.w, lay.h);
          }
        }
      }
      // comments become real PDF comments that other apps can open
      for (const it of list.filter(i => i.tool === 'note')) {
        const page = pages[it.page - 1];
        const r = rectToUser(page, { x: it.x, y: it.y, w: it.w, h: it.h });
        const W = r.width, H = r.height;
        const ap = doc.context.formXObject([
          L.setFillingRgbColor(1, 0.82, 0.2), L.setStrokingRgbColor(0.55, 0.4, 0), L.setLineWidth(1),
          L.moveTo(0.5, 0.5), L.lineTo(W - 0.5, 0.5), L.lineTo(W - 0.5, H - 0.5), L.lineTo(0.5, H - 0.5), L.closePath(), L.fillAndStroke(),
          L.moveTo(W * 0.2, H * 0.7), L.lineTo(W * 0.8, H * 0.7), L.moveTo(W * 0.2, H * 0.5), L.lineTo(W * 0.8, H * 0.5), L.moveTo(W * 0.2, H * 0.3), L.lineTo(W * 0.6, H * 0.3), L.stroke(),
        ], { BBox: [0, 0, W, H] });
        const annot = doc.context.obj({
          Type: 'Annot', Subtype: 'Text', Rect: [r.x, r.y, r.x + W, r.y + H], Contents: L.PDFHexString.fromText(it.text || ''),
          Name: 'Comment', C: [1, 0.82, 0.2], F: 4, Open: false, M: L.PDFString.fromDate(new Date()), AP: { N: doc.context.register(ap) },
        });
        page.node.addAnnot(doc.context.register(annot));
      }
      await showResult(v, [{ name: baseName(file.name) + '-edited.pdf', data: await doc.save() }]);
    }));
    syncProps();
    showPage(1);
  });
  return v;
}

/* Fill forms */
function toolForms() {
  const v = toolShell('forms');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const doc = await loadLib(bytes);
    const fields = doc.getForm().getFields();
    const L = window.PDFLib;
    const kindOf = f => f instanceof L.PDFTextField ? 'TextField' : f instanceof L.PDFCheckBox ? 'CheckBox' : f instanceof L.PDFDropdown ? 'Dropdown'
      : f instanceof L.PDFRadioGroup ? 'RadioGroup' : f instanceof L.PDFOptionList ? 'OptionList' : 'Other';
    const usable = fields.filter(f => ['TextField', 'CheckBox', 'Dropdown', 'RadioGroup', 'OptionList'].includes(kindOf(f)) && !f.isReadOnly());
    if (!usable.length) { body.appendChild(h(`<p class="hint">${esc(t('noFields'))} <a href="#edit">${esc(t('t_edit'))}</a></p>`)); return; }
    const pretty = n => n.replace(/[._\[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    const form = h(`<div><p class="hint">${esc(t('fieldsFound', { n: usable.length }))}</p><div class="opts"></div>
        <label class="check" style="margin-top:12px"><input type="checkbox" name="flatten"> ${esc(t('flatten'))}</label>
        <p class="hint">${esc(t('flattenHint'))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('save'))}</button></div></div>`);
    const grid = form.querySelector('.opts');
    usable.forEach((f, i) => {
      const k = kindOf(f), label = esc(pretty(f.getName()) || `#${i + 1}`);
      let html;
      if (k === 'TextField') html = f.isMultiline()
        ? `<label class="field" style="grid-column:1/-1"><span>${label}</span><textarea data-i="${i}" rows="3" dir="auto">${esc(f.getText() || '')}</textarea></label>`
        : `<label class="field"><span>${label}</span><input type="text" data-i="${i}" dir="auto" value="${esc(f.getText() || '')}"></label>`;
      else if (k === 'CheckBox') html = `<label class="check field" style="flex-direction:row"><input type="checkbox" data-i="${i}" ${f.isChecked() ? 'checked' : ''}> ${label}</label>`;
      else {
        const sel = k === 'RadioGroup' ? f.getSelected() : (f.getSelected() || [])[0];
        html = `<label class="field"><span>${label}</span><select data-i="${i}"><option value=""></option>${f.getOptions().map(o => `<option ${o === sel ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
      }
      grid.appendChild(h(html));
    });
    form.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const work = await loadLib(bytes);
      const wf = work.getForm();
      const helv = await work.embedFont(StandardFonts.Helvetica);
      const flatten = form.querySelector('[name=flatten]').checked;
      const latin = s => /^[\x00-\xFF–—‘’“”€]*$/.test(s);
      let needsViewerAppearance = false;
      const afterFlatten = [];
      for (const el of form.querySelectorAll('[data-i]')) {
        const f = wf.getField(usable[+el.dataset.i].getName());
        const k = kindOf(f);
        if (k === 'TextField') {
          const val2 = el.value;
          if (latin(val2)) { f.setText(val2 || undefined); f.updateAppearances(helv); continue; }
          if (flatten) {
            // Draw non-Latin (e.g. Arabic) text as an image inside each widget box, then leave the field empty.
            for (const w of f.acroField.getWidgets()) {
              const page = wf.findWidgetPage(w); const r = w.getRectangle();
              const fs = f.isMultiline() ? 11 : Math.min(14, r.height * 0.65);
              const tc = textCanvas(val2, { px: fs, color: '#000', weight: '400', scale: 4 });
              const s = Math.min(1, (r.width - 4) / tc.width, (r.height - 2) / tc.height);
              const img = await embedCanvasPng(work, tc.canvas);
              const w2 = tc.width * s, h2 = tc.height * s;
              const rtl = hasArabic(val2);
              afterFlatten.push(() => page.drawImage(img, { x: rtl ? r.x + r.width - w2 - 2 : r.x + 2, y: r.y + (r.height - h2) / 2, width: w2, height: h2 }));
            }
            f.setText(undefined); f.updateAppearances(helv);
          } else { f.setText(val2); needsViewerAppearance = true; }
        } else if (k === 'CheckBox') { el.checked ? f.check() : f.uncheck(); f.updateAppearances(); }
        else if (k === 'RadioGroup') { if (el.value) f.select(el.value); else f.clear(); f.updateAppearances(); }
        else { if (el.value) f.select(el.value); else f.clear(); f.updateAppearances(helv); }
      }
      if (flatten) { wf.flatten({ updateFieldAppearances: false }); afterFlatten.forEach(fn => fn()); }
      if (needsViewerAppearance) wf.acroForm.dict.set(window.PDFLib.PDFName.of('NeedAppearances'), window.PDFLib.PDFBool.True);
      await showResult(v, [{ name: baseName(file.name) + '-filled.pdf', data: await work.save({ updateFieldAppearances: false }) }]);
    }));
    body.appendChild(form);
  });
  return v;
}

/* Compress (two modes: smart keeps text, maximum turns pages into images) */
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function smartCompress(bytes, maxSide, quality) {
  const L = window.PDFLib; const { PDFName, PDFRawStream, PDFArray, PDFNumber } = L;
  const doc = await loadLib(bytes);
  const N = k => PDFName.of(k);
  const num = o => (o instanceof PDFNumber ? o.asNumber() : 0);
  const objs = doc.context.enumerateIndirectObjects();
  let changed = 0, k = 0;
  for (const [ref, obj] of objs) {
    k++;
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (String(d.get(N('Subtype'))) !== '/Image' || d.get(N('ImageMask')) || d.get(N('Decode'))) continue;
    const w = num(d.lookup(N('Width'))), hgt = num(d.lookup(N('Height')));
    if (w * hgt < 40000 || obj.contents.length < 15000) continue;
    let f = d.lookup(N('Filter'));
    if (f instanceof PDFArray) f = f.size() === 1 ? f.lookup(0) : null;
    const filter = f ? String(f) : '';
    let cs = d.lookup(N('ColorSpace')), comps = 0;
    if (cs instanceof PDFName) comps = { '/DeviceRGB': 3, '/DeviceGray': 1 }[String(cs)] || 0;
    else if (cs instanceof PDFArray && String(cs.lookup(0)) === '/ICCBased') { const s = cs.lookup(1); comps = s && s.dict ? num(s.dict.lookup(N('N'))) : 0; if (comps !== 1 && comps !== 3) comps = 0; }
    if (!comps) continue;
    if (k % 5 === 0) await progress(t('compressImages', { n: changed }));
    const scale = Math.min(1, maxSide / Math.max(w, hgt));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(hgt * scale));
    const ctx = c.getContext('2d');
    try {
      if (filter === '/DCTDecode') {
        const bmp = await createImageBitmap(new Blob([obj.contents], { type: 'image/jpeg' }));
        ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
      } else if (filter === '/FlateDecode' && num(d.lookup(N('BitsPerComponent'))) === 8) {
        const dp = d.lookup(N('DecodeParms'));
        if (dp && num(dp.lookup?.(N('Predictor'))) > 1) continue;
        const raw = await inflate(obj.contents);
        if (raw.length < w * hgt * comps) continue;
        const id = new ImageData(w, hgt);
        for (let i = 0, j = 0; i < w * hgt; i++, j += comps) {
          const o = i * 4;
          if (comps === 3) { id.data[o] = raw[j]; id.data[o + 1] = raw[j + 1]; id.data[o + 2] = raw[j + 2]; }
          else id.data[o] = id.data[o + 1] = id.data[o + 2] = raw[j];
          id.data[o + 3] = 255;
        }
        const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = hgt; tmp.getContext('2d').putImageData(id, 0, 0);
        ctx.drawImage(tmp, 0, 0, c.width, c.height); tmp.width = tmp.height = 0;
      } else continue;
    } catch { continue; }
    const jpg = new Uint8Array(await (await canvasBlob(c, 'image/jpeg', quality)).arrayBuffer());
    c.width = c.height = 0;
    if (jpg.length >= obj.contents.length * 0.9) continue;
    const nd = doc.context.obj({});
    for (const [key, value] of d.entries()) {
      if (!['/Filter', '/DecodeParms', '/Length', '/Width', '/Height', '/ColorSpace', '/BitsPerComponent'].includes(String(key))) nd.set(key, value);
    }
    nd.set(N('Width'), PDFNumber.of(Math.max(1, Math.round(w * scale)))); nd.set(N('Height'), PDFNumber.of(Math.max(1, Math.round(hgt * scale))));
    nd.set(N('ColorSpace'), N('DeviceRGB')); nd.set(N('BitsPerComponent'), PDFNumber.of(8)); nd.set(N('Filter'), N('DCTDecode'));
    doc.context.assign(ref, PDFRawStream.of(nd, jpg));
    changed++;
  }
  return { data: await doc.save({ useObjectStreams: true }), changed };
}

function toolCompress() {
  const v = toolShell('compress');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: js.numPages }))}</p>
        <div class="field" style="margin-top:12px"><span>${esc(t('compressMode'))}</span>
          ${seg('mode', [['smart', t('modeSmart')], ['raster', t('modeRaster')]], 'smart')}</div>
        <div class="field" style="margin-top:12px"><span>${esc(t('level'))}</span>
          ${seg('lvl', [['light', t('lvlLight')], ['medium', t('lvlMedium')], ['strong', t('lvlStrong')]], 'medium')}</div>
        <p class="hint" data-note></p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('compressBtn'))}</button></div></div>`);
    const note = () => { const n = opts.querySelector('[data-note]'); const smart = val(opts, 'mode') === 'smart'; n.textContent = t(smart ? 'smartNote' : 'compressNote'); n.className = smart ? 'hint' : 'warn'; };
    opts.addEventListener('change', note); note();
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const lvl = val(opts, 'lvl');
      let data;
      if (val(opts, 'mode') === 'smart') {
        const S = { light: [2400, 0.8], medium: [1600, 0.68], strong: [1100, 0.5] }[lvl];
        ({ data } = await smartCompress(bytes, S[0], S[1]));
      } else {
        const R = { light: [2, 0.75], medium: [1.5, 0.6], strong: [1.1, 0.45] }[lvl];
        const out = await PDFDocument.create();
        for (let i = 1; i <= js.numPages; i++) {
          await progress(t('processingPage', { n: i, total: js.numPages }));
          const { canvas, width, height } = await renderPage(js, i, { scale: R[0], maxSide: 3000 });
          const blob = await canvasBlob(canvas, 'image/jpeg', R[1]);
          canvas.width = canvas.height = 0;
          const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
          out.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
        }
        data = await out.save();
      }
      const smaller = data.length < bytes.length * 0.98;
      const pct = Math.round((1 - data.length / bytes.length) * 100);
      const info = `<p>${esc(t('sizeChange', { a: fmtSize(bytes.length), b: fmtSize(smaller ? data.length : bytes.length) }))} ${smaller ? `(−${pct}%)` : ''}</p>`
        + (smaller ? '' : `<p class="warn">${esc(t(val(opts, 'mode') === 'smart' ? 'smartNoGain' : 'compressNoGain'))}</p>`);
      if (!smaller) data = bytes;
      await showResult(v, [{ name: baseName(file.name) + '-compressed.pdf', data }], info);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* ---------- small geometry helpers for the scanner ---------- */
function otsu(gray) {
  const hist = new Array(256).fill(0); for (const g of gray) hist[g]++;
  const total = gray.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF; const b = wB * wF * (mB - mF) ** 2;
    if (b > best) { best = b; th = i; }
  }
  return th;
}
/** Guess the paper's 4 corners in a photo. Returns fractions [tl, tr, br, bl] or null. */
function detectPaper(canvas) {
  const S = 240; const sc = S / Math.max(canvas.width, canvas.height);
  const w = Math.max(8, Math.round(canvas.width * sc)), hh = Math.max(8, Math.round(canvas.height * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const ctx = c.getContext('2d'); ctx.filter = 'blur(1px)'; ctx.drawImage(canvas, 0, 0, w, hh);
  const px = ctx.getImageData(0, 0, w, hh).data; const gray = new Uint8Array(w * hh);
  for (let i = 0; i < w * hh; i++) gray[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0;
  const th = otsu(gray);
  const lab = new Int32Array(w * hh).fill(-1); let bestId = -1, bestSize = 0, id = 0; const stack = [];
  for (let s = 0; s < w * hh; s++) {
    if (gray[s] <= th || lab[s] !== -1) continue;
    let size = 0; stack.push(s); lab[s] = id;
    while (stack.length) {
      const p = stack.pop(); size++; const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < hh - 1 ? p + w : -1]) {
        if (q >= 0 && lab[q] === -1 && gray[q] > th) { lab[q] = id; stack.push(q); }
      }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  if (bestSize < w * hh * 0.15 || bestSize > w * hh * 0.97) return null;
  let tl, tr, br, bl, a = Infinity, b = -Infinity, cc = -Infinity, dd = Infinity;
  for (let p = 0; p < w * hh; p++) {
    if (lab[p] !== bestId) continue; const x = p % w, y = (p / w) | 0;
    if (x + y < a) { a = x + y; tl = [x, y]; } if (x + y > b) { b = x + y; br = [x, y]; }
    if (x - y > cc) { cc = x - y; tr = [x, y]; } if (x - y < dd) { dd = x - y; bl = [x, y]; }
  }
  return [tl, tr, br, bl].map(([x, y]) => ({ x: x / (w - 1), y: y / (hh - 1) }));
}
/** Perspective-correct the quad (pixel corners tl,tr,br,bl) of src into a flat rectangle. */
function warpQuad(src, q, maxOut = 2200) {
  const d = (p, r) => Math.hypot(p.x - r.x, p.y - r.y);
  let W = Math.max(d(q[0], q[1]), d(q[3], q[2])), H = Math.max(d(q[0], q[3]), d(q[1], q[2]));
  const s = Math.min(1, maxOut / Math.max(W, H)); W = Math.max(2, Math.round(W * s)); H = Math.max(2, Math.round(H * s));
  // square -> quad homography
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / den, hh = (dx1 * sy - sx * dy1) / den;
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + hh * p3.x, c = p0.x;
  const dd = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + hh * p3.y, f = p0.y;
  const sctx = src.getContext('2d'); const sd = sctx.getImageData(0, 0, src.width, src.height).data; const SW = src.width, SH = src.height;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const octx = out.getContext('2d'); const od = octx.createImageData(W, H); const o = od.data;
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1); const z = g * u + hh * v + 1;
      let X = (a * u + b * v + c) / z, Y = (dd * u + e * v + f) / z;
      X = Math.min(SW - 1.001, Math.max(0, X)); Y = Math.min(SH - 1.001, Math.max(0, Y));
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0;
      const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4; const k = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        o[k + ch] = (sd[i00 + ch] * (1 - fx) + sd[i10 + ch] * fx) * (1 - fy) + (sd[i01 + ch] * (1 - fx) + sd[i11 + ch] * fx) * fy;
      }
      o[k + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}
/** Clean-up filters: 'color' (light boost), 'gray', 'doc' (flattened lighting, crisp black on white). */
function enhance(src, mode) {
  const W = src.width, H = src.height;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d'); ctx.drawImage(src, 0, 0);
  if (mode === 'original') return out;
  const id = ctx.getImageData(0, 0, W, H); const p = id.data;
  if (mode === 'color') {
    for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) p[i + c] = Math.min(255, Math.max(0, (p[i + c] - 128) * 1.15 + 140));
  } else {
    // background estimate: heavy blur at low resolution
    const bw = Math.max(4, Math.round(W / 24)), bh = Math.max(4, Math.round(H / 24));
    const b = document.createElement('canvas'); b.width = bw; b.height = bh; const bctx = b.getContext('2d');
    bctx.filter = 'blur(2px)'; bctx.drawImage(src, 0, 0, bw, bh);
    const big = document.createElement('canvas'); big.width = W; big.height = H; const g2 = big.getContext('2d');
    g2.imageSmoothingQuality = 'high'; g2.drawImage(b, 0, 0, W, H);
    const bg = g2.getImageData(0, 0, W, H).data;
    for (let i = 0; i < p.length; i += 4) {
      const gray = p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11;
      let vOut;
      if (mode === 'gray') vOut = gray;
      else {
        const bgv = Math.max(1, bg[i] * 0.3 + bg[i + 1] * 0.59 + bg[i + 2] * 0.11);
        let r = gray / bgv; // ~1 for paper, lower for ink
        r = (r - 0.55) / 0.33; // stretch
        vOut = 255 * Math.min(1, Math.max(0, r)) ** 1.6;
      }
      p[i] = p[i + 1] = p[i + 2] = vOut;
    }
  }
  ctx.putImageData(id, 0, 0);
  return out;
}

/* Scan with camera */
function toolScan() {
  const v = toolShell('scan');
  const body = v.querySelector('.body');
  const pages = []; // {src: canvas, quad: [{x,y} fractions], rot: 0}
  let filter = 'doc';
  const pick = h(`<div>
      <div class="btn-row" style="margin-top:0">
        <label class="btn primary">${esc(t('takePhoto'))}<input type="file" accept="image/*" capture="environment" hidden data-cam></label>
        <label class="btn">${esc(t('chooseImages'))}<input type="file" accept="image/*" multiple hidden data-pick></label>
      </div>
      <p class="hint">${esc(t('scanHint'))}</p>
      <div data-editor></div>
      <div data-list></div>
    </div>`);
  body.appendChild(pick);
  const listEl = pick.querySelector('[data-list]'), editorEl = pick.querySelector('[data-editor]');
  async function addFiles(files) {
    await run(v, async () => {
      for (const f of files) {
        await progress(t('working'));
        const src = await imageToCanvas(f, 2400);
        const quad = detectPaper(src) || [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
        pages.push({ src, quad, rot: 0 });
      }
    });
    drawList();
    if (files.length === 1) editCorners(pages[pages.length - 1]);
  }
  pick.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('change', () => { if (i.files.length) addFiles([...i.files]); i.value = ''; }));

  function processed(pg, maxOut = 2200) {
    const q = pg.quad.map(p => ({ x: p.x * (pg.src.width - 1), y: p.y * (pg.src.height - 1) }));
    let c = warpQuad(pg.src, q, maxOut);
    if (pg.rot) {
      const r = document.createElement('canvas'); const swap = pg.rot % 180 !== 0;
      r.width = swap ? c.height : c.width; r.height = swap ? c.width : c.height;
      const x = r.getContext('2d'); x.translate(r.width / 2, r.height / 2); x.rotate(pg.rot * Math.PI / 180); x.drawImage(c, -c.width / 2, -c.height / 2); c = r;
    }
    return enhance(c, filter);
  }
  function drawList() {
    listEl.innerHTML = '';
    if (!pages.length) return;
    const fl = h(`<div class="field" style="margin-top:14px"><span>${esc(t('scanLook'))}</span>
        ${seg('look', [['doc', t('lookDoc')], ['gray', t('lookGray')], ['color', t('lookColor')], ['original', t('lookOriginal')]], filter)}</div>`);
    fl.addEventListener('change', () => { filter = val(fl, 'look'); drawList(); });
    listEl.appendChild(fl);
    const grid = h('<div class="pages"></div>');
    pages.forEach((pg, i) => {
      const card = h(`<div class="pg" style="cursor:default"><span class="num">${i + 1}</span><div class="box"><img alt=""></div>
          <div class="acts">
            <button class="icon-btn" data-a="back" title="${esc(t('moveUp'))}">${lang === 'ar' ? ICONS.right : ICONS.left}</button>
            <button class="icon-btn" data-a="crop" title="${esc(t('adjustCorners'))}">${ICONS.crop}</button>
            <button class="icon-btn" data-a="rot" title="${esc(t('rotRight'))}">${ICONS.rotR}</button>
            <button class="icon-btn" data-a="del" title="${esc(t('remove'))}">${ICONS.trash}</button>
            <button class="icon-btn" data-a="fwd" title="${esc(t('moveDown'))}">${lang === 'ar' ? ICONS.left : ICONS.right}</button>
          </div></div>`);
      requestAnimationFrame(() => { card.querySelector('img').src = processed(pg, 500).toDataURL('image/jpeg', 0.8); });
      card.addEventListener('click', e => {
        const a = e.target.closest('button')?.dataset.a; if (!a) return;
        if (a === 'crop') return editCorners(pg);
        if (a === 'rot') pg.rot = (pg.rot + 90) % 360;
        if (a === 'del') pages.splice(i, 1);
        if (a === 'back' && i > 0) [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
        if (a === 'fwd' && i < pages.length - 1) [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
        drawList();
      });
      grid.appendChild(card);
    });
    listEl.appendChild(grid);
    const row = h(`<div class="btn-row"><button class="btn primary" data-go>${esc(t('makePdf'))}</button></div>`);
    row.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const out = await PDFDocument.create();
      for (let i = 0; i < pages.length; i++) {
        await progress(t('processingPage', { n: i + 1, total: pages.length }));
        const c = processed(pages[i]);
        const img = await out.embedJpg(new Uint8Array(await (await canvasBlob(c, 'image/jpeg', filter === 'doc' ? 0.7 : 0.8)).arrayBuffer()));
        let [pw, ph] = [595.28, 841.89]; if (c.width > c.height) [pw, ph] = [ph, pw];
        const s = Math.min(pw / c.width, ph / c.height); const w = c.width * s, hh = c.height * s;
        out.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - hh) / 2, width: w, height: hh });
        c.width = c.height = 0;
      }
      await showResult(v, [{ name: 'scan.pdf', data: await out.save() }]);
    }));
    listEl.appendChild(row);
  }
  function editCorners(pg) {
    editorEl.innerHTML = '';
    const q = pg.quad.map(p => ({ ...p }));
    const ed = h(`<div class="panel" style="margin-top:12px;padding:12px">
        <p class="hint" style="margin-top:0">${esc(t('cornersHint'))}</p>
        <div class="stage-wrap"><div class="stage quad-stage"><img alt="" src="${pg.src.toDataURL('image/jpeg', 0.8)}">
          <svg class="quad" preserveAspectRatio="none" viewBox="0 0 1000 1000"><polygon /></svg>
          ${[0, 1, 2, 3].map(i => `<span class="corner" data-c="${i}"></span>`).join('')}</div></div>
        <div class="btn-row" style="justify-content:center"><button class="btn" data-whole>${esc(t('wholePhoto'))}</button><button class="btn primary" data-done>${esc(t('doneBtn'))}</button></div></div>`);
    const stage = ed.querySelector('.stage'), poly = ed.querySelector('polygon');
    const lay = () => {
      ed.querySelectorAll('.corner').forEach((c, i) => { c.style.left = q[i].x * 100 + '%'; c.style.top = q[i].y * 100 + '%'; });
      poly.setAttribute('points', q.map(p => `${p.x * 1000},${p.y * 1000}`).join(' '));
    };
    lay();
    ed.querySelectorAll('.corner').forEach(c => c.addEventListener('pointerdown', e => {
      e.preventDefault(); c.setPointerCapture(e.pointerId); const i = +c.dataset.c; const r = stage.getBoundingClientRect();
      const mv = ev => { q[i].x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)); q[i].y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)); lay(); };
      const up = () => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); };
      c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    }));
    ed.querySelector('[data-whole]').addEventListener('click', () => { q.splice(0, 4, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }); lay(); });
    ed.querySelector('[data-done]').addEventListener('click', () => { pg.quad = q; editorEl.innerHTML = ''; drawList(); });
    editorEl.appendChild(ed);
    ed.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return v;
}

/* Page viewer used by Crop and Redact */
function pageViewer(ui, js, onShow) {
  const total = js.numPages; const cache = new Map();
  const stage = ui.querySelector('.stage'), img = stage.querySelector('img');
  const view = { current: 1, w: 1, h: 1, stage, img };
  view.show = async n => {
    view.current = n;
    ui.querySelector('[data-pn]').textContent = `${n} / ${total}`;
    ui.querySelector('[data-prev]').disabled = n <= 1;
    ui.querySelector('[data-next]').disabled = n >= total;
    if (!cache.has(n)) {
      busy(true);
      try { const r = await renderPage(js, n, { width: Math.min(1400, Math.max(600, stage.parentElement.clientWidth * (window.devicePixelRatio || 1))) }); cache.set(n, { url: r.canvas.toDataURL('image/jpeg', 0.85), w: r.width, h: r.height }); }
      finally { busy(false); }
    }
    const c = cache.get(n); view.w = c.w; view.h = c.h; img.src = c.url; onShow(n);
  };
  ui.querySelector('[data-prev]').addEventListener('click', () => view.show(view.current - 1));
  ui.querySelector('[data-next]').addEventListener('click', () => view.show(view.current + 1));
  return view;
}
const pagerHtml = () => `<div class="pager"><button class="btn small" data-prev>${esc(t('prev'))}</button><span data-pn></span><button class="btn small" data-next>${esc(t('next'))}</button></div>
  <div class="stage-wrap"><div class="stage"><img alt=""></div></div>`;
/** Make a rectangle element draggable (move) and resizable (corner dot). r = {x,y,w,h} fractions. */
function rectDrag(el, stage, r, onChange) {
  const drag = (e, fn) => {
    e.preventDefault(); e.stopPropagation(); e.target.setPointerCapture(e.pointerId);
    const b = stage.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, o = { ...r };
    const mv = ev => { fn(o, (ev.clientX - sx) / b.width, (ev.clientY - sy) / b.height); onChange(); };
    const up = () => { e.target.removeEventListener('pointermove', mv); e.target.removeEventListener('pointerup', up); e.target.removeEventListener('pointercancel', up); };
    e.target.addEventListener('pointermove', mv); e.target.addEventListener('pointerup', up); e.target.addEventListener('pointercancel', up);
  };
  el.addEventListener('pointerdown', e => {
    if (e.target !== el) return;
    drag(e, (o, dx, dy) => { r.x = Math.min(1 - r.w, Math.max(0, o.x + dx)); r.y = Math.min(1 - r.h, Math.max(0, o.y + dy)); });
  });
  el.querySelectorAll('[data-h]').forEach(hd => hd.addEventListener('pointerdown', e => drag(e, (o, dx, dy) => {
    const k = hd.dataset.h;
    if (k.includes('l')) { const nx = Math.min(o.x + o.w - 0.02, Math.max(0, o.x + dx)); r.w = o.w + (o.x - nx); r.x = nx; }
    if (k.includes('r')) r.w = Math.min(1 - o.x, Math.max(0.02, o.w + dx));
    if (k.includes('t')) { const ny = Math.min(o.y + o.h - 0.02, Math.max(0, o.y + dy)); r.h = o.h + (o.y - ny); r.y = ny; }
    if (k.includes('b')) r.h = Math.min(1 - o.y, Math.max(0.01, o.h + dy));
  })));
}
const placeRect = (el, r) => { el.style.left = r.x * 100 + '%'; el.style.top = r.y * 100 + '%'; el.style.width = r.w * 100 + '%'; el.style.height = r.h * 100 + '%'; };
/** Visual rect (fractions, top-left origin) -> PDF user-space rectangle. */
function rectToUser(page, r) {
  const box = visualBox(page);
  const a = toUser(box, r.x * box.vw, box.vh - (r.y + r.h) * box.vh), b = toUser(box, (r.x + r.w) * box.vw, box.vh - r.y * box.vh);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/* Crop */
function toolCrop() {
  const v = toolShell('crop');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const r = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
    const ui = h(`<div style="margin-top:14px">
        <p class="hint" style="margin-top:0">${esc(t('cropHint'))}</p>
        <div class="field"><span>${esc(t('applyTo'))}</span>${seg('scope', [['all', t('allPages')], ['this', t('thisPage')]], 'all')}</div>
        ${pagerHtml()}
        <div class="btn-row" style="justify-content:center"><button class="btn primary" data-save>${esc(t('cropBtn'))}</button></div></div>`);
    body.appendChild(ui);
    const view = pageViewer(ui, js, () => {});
    const el = h(`<div class="crop-rect">${['tl', 'tr', 'bl', 'br'].map(k => `<span class="hd" data-h="${k}"></span>`).join('')}</div>`);
    view.stage.appendChild(el); placeRect(el, r);
    rectDrag(el, view.stage, r, () => placeRect(el, r));
    ui.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      const doc = await loadLib(bytes); const pages = doc.getPages();
      const targets = val(ui, 'scope') === 'all' ? pages : [pages[view.current - 1]];
      for (const p of targets) { const u = rectToUser(p, r); p.setMediaBox(u.x, u.y, u.width, u.height); p.setCropBox(u.x, u.y, u.width, u.height); }
      await showResult(v, [{ name: baseName(file.name) + '-cropped.pdf', data: await doc.save() }]);
    }));
    view.show(1);
  });
  return v;
}

/* Redact */
function toolRedact() {
  const v = toolShell('redact');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const boxes = []; // {page, x, y, w, h}
    const ui = h(`<div style="margin-top:14px">
        <p class="hint" style="margin-top:0">${esc(t('redactHint'))}</p>
        ${pagerHtml()}
        <p class="warn">${esc(t('redactNote'))}</p>
        <div class="btn-row" style="justify-content:center"><button class="btn primary" data-save>${esc(t('redactBtn'))}</button></div></div>`);
    body.appendChild(ui);
    const view = pageViewer(ui, js, () => draw());
    function draw() {
      view.stage.querySelectorAll('.redact-box').forEach(n => n.remove());
      for (const b of boxes.filter(x => x.page === view.current)) {
        const el = h(`<div class="redact-box"><button class="x" type="button">×</button><span class="hd" data-h="br"></span></div>`);
        placeRect(el, b);
        el.querySelector('.x').addEventListener('pointerdown', e => e.stopPropagation());
        el.querySelector('.x').addEventListener('click', e => { e.stopPropagation(); boxes.splice(boxes.indexOf(b), 1); draw(); });
        rectDrag(el, view.stage, b, () => placeRect(el, b));
        view.stage.appendChild(el);
      }
    }
    view.stage.addEventListener('click', e => {
      if (e.target !== view.img) return;
      const r = view.stage.getBoundingClientRect(); const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      const w = 0.3, hh = 0.035;
      boxes.push({ page: view.current, w, h: hh, x: Math.min(1 - w, Math.max(0, fx - w / 2)), y: Math.min(1 - hh, Math.max(0, fy - hh / 2)) });
      draw();
    });
    ui.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      if (!boxes.length) throw new Error(t('redactNothing'));
      const doc = await loadLib(bytes);
      const pageNums = [...new Set(boxes.map(b => b.page))].sort((a, b) => a - b);
      for (const n of pageNums) {
        await progress(t('processingPage', { n, total: js.numPages }));
        const { canvas, width, height } = await renderPage(js, n, { scale: 200 / 72, maxSide: 3500 });
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#000';
        for (const b of boxes.filter(x => x.page === n)) ctx.fillRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height);
        const img = await doc.embedJpg(new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.85)).arrayBuffer()));
        canvas.width = canvas.height = 0;
        const np = doc.insertPage(n - 1, [width, height]);
        np.drawImage(img, { x: 0, y: 0, width, height });
        doc.removePage(n);
      }
      await showResult(v, [{ name: baseName(file.name) + '-redacted.pdf', data: await doc.save() }]);
    }));
    view.show(1);
  });
  return v;
}

/* Files shared into the app (Android share sheet, or "Open with" on desktop) */
let incomingFiles = null;
let incomingFrom = null;
async function readSharedFiles() {
  try {
    const cache = await caches.open('shared-files');
    const keys = await cache.keys(); const files = [];
    for (const k of keys) {
      const r = await cache.match(k); const blob = await r.blob();
      files.push(new File([blob], decodeURIComponent(r.headers.get('x-name') || 'file'), { type: blob.type }));
      await cache.delete(k);
    }
    return files;
  } catch { return []; }
}
function sharedView() {
  const fromFiles = incomingFrom === 'files'; incomingFrom = null;
  const v = h(`<section><div class="tool-head"><a class="back" href="#${fromFiles ? 'files' : ''}">${lang === 'ar' ? '→' : '←'} ${esc(t('back'))}</a><h2>${esc(t(fromFiles ? 'myFiles' : 'sharedTitle'))}</h2></div>
      <p class="tool-desc" data-names></p><div class="grid"></div></section>`);
  (async () => {
    if (!incomingFiles || !incomingFiles.length) incomingFiles = await readSharedFiles();
    const files = incomingFiles || [];
    if (!files.length) { v.querySelector('[data-names]').textContent = t('sharedNone'); return; }
    v.querySelector('[data-names]').textContent = t(fromFiles ? 'filesPick' : 'sharedPick', { names: files.map(f => f.name).join(', ') });
    const isPdf = files.some(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const ids = isPdf ? TOOLS.map(x => x.id).filter(id => !['img2pdf', 'scan'].includes(id)) : ['img2pdf', 'scan', 'ocr'];
    const g = v.querySelector('.grid');
    for (const id of ids) g.appendChild(h(`<a class="tool-card" href="#${id}"><div class="ico">${ICONS[id]}</div><b>${esc(t('t_' + id))}</b><span>${esc(t('d_' + id))}</span></a>`));
  })();
  return v;
}
function feedIncoming(view) {
  if (!incomingFiles || !incomingFiles.length) return;
  const files = incomingFiles; incomingFiles = null;
  const inp = view.querySelector('.drop input, input[data-pick]');
  if (!inp) return;
  try { const dt = new DataTransfer(); files.forEach(f => dt.items.add(f)); inp.files = dt.files; inp.dispatchEvent(new Event('change')); } catch {}
}
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async params => {
    if (!params.files || !params.files.length) return;
    incomingFiles = await Promise.all(params.files.map(fh => fh.getFile()));
    location.hash = 'shared'; route(true);
  });
}

/* ---------------- Office conversion (all in the browser) ---------------- */
const officeLoaded = new Set();
async function needOffice(...names) {
  for (const n of names) if (!officeLoaded.has(n)) { await loadScript(libUrl('office/' + n)); officeLoaded.add(n); }
}
/** An off-screen box to lay out documents in before taking a picture of them. */
function officeHost(width) {
  const wrap = h('<div style="position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none" aria-hidden="true"><div class="office-host"></div></div>');
  document.body.appendChild(wrap);
  const host = wrap.firstChild; if (width) host.style.width = width + 'px';
  return { host, done: () => wrap.remove() };
}
const snapEl = (el, scale, w, hh) => window.html2canvas(el, { scale, backgroundColor: '#ffffff', logging: false, useCORS: true, width: w, height: hh, windowWidth: Math.max(1200, w || 0) });
/** Cut a tall canvas into page-height pieces, preferring blank rows so lines of text are not cut in half. */
function cutCanvas(canvas, pieceH) {
  const out = []; const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let y = 0;
  while (y < canvas.height - 2) {
    let end = Math.min(canvas.height, y + pieceH);
    if (end < canvas.height) {
      const look = Math.floor(pieceH * 0.2);
      const band = ctx.getImageData(0, end - look, canvas.width, look).data;
      for (let r = look - 1; r >= 0; r--) {
        let blank = true;
        for (let x = 0; x < canvas.width; x += 3) { const i = (r * canvas.width + x) * 4; if (band[i] < 235 || band[i + 1] < 235 || band[i + 2] < 235) { blank = false; break; } }
        if (blank) { end = end - look + r + 1; break; }
      }
    }
    out.push({ y, h: end - y }); y = end;
  }
  return out;
}
/** Add a picture (canvas, or part of one) to the PDF as a page. */
async function addCanvasPage(doc, canvas, pageW, pageH, place) {
  const blob = await canvasBlob(canvas, 'image/jpeg', 0.9);
  const img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
  const page = doc.addPage([pageW, pageH]);
  const p = place || { x: 0, y: 0, w: pageW, h: pageH };
  page.drawImage(img, { x: p.x, y: pageH - p.y - p.h, width: p.w, height: p.h });
  return page;
}
const PX2PT = 0.75;
function pieceCanvas(src, y, hh) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = Math.max(1, hh);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, y, src.width, hh, 0, 0, src.width, hh);
  return c;
}

/* Word -> PDF */
async function docxToPdf(buf, doc) {
  await needOffice('docx-preview.min.js', 'html2canvas-pro.min.js');
  const { host, done } = officeHost();
  try {
    await window.docx.renderAsync(buf, host, host, { inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: true });
    await document.fonts?.ready;
    const secs = [...host.querySelectorAll('section.docx')];
    if (!secs.length) throw new Error(t('officeEmpty'));
    let n = 0;
    for (const s of secs) {
      await progress(t('officePage', { n: ++n }));
      const cs = getComputedStyle(s);
      const W = s.offsetWidth, pageH = parseFloat(cs.minHeight) || W * 1.414;
      const padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
      s.style.minHeight = '0';
      const scale = 2, H = s.offsetHeight;
      const canvas = await snapEl(s, scale, W, H);
      if (H <= pageH * 1.01) { const c = pieceCanvas(canvas, 0, Math.min(canvas.height, Math.round(pageH * scale))); const full = document.createElement('canvas'); full.width = c.width; full.height = Math.round(pageH * scale); const fx = full.getContext('2d'); fx.fillStyle = '#fff'; fx.fillRect(0, 0, full.width, full.height); fx.drawImage(c, 0, 0); await addCanvasPage(doc, full, W * PX2PT, pageH * PX2PT); continue; }
      // longer than one page: cut the body into pages and keep the margins on every page
      const body = pieceCanvas(canvas, Math.round(padT * scale), canvas.height - Math.round((padT + padB) * scale));
      for (const part of cutCanvas(body, Math.round((pageH - padT - padB) * scale))) {
        await addCanvasPage(doc, pieceCanvas(body, part.y, part.h), W * PX2PT, pageH * PX2PT, { x: 0, y: padT * PX2PT, w: W * PX2PT, h: part.h / scale * PX2PT });
      }
    }
  } finally { done(); }
}

/* Excel -> PDF */
async function xlsxToPdf(buf, doc) {
  await needOffice('xlsx.full.min.js', 'html2canvas-pro.min.js');
  const XLSX = window.XLSX;
  const wb = XLSX.read(buf, { type: 'array', cellDates: true, cellStyles: true });
  const rtl = !!wb.Workbook?.Views?.[0]?.RTL;
  let pages = 0;
  for (const [i, name] of wb.SheetNames.entries()) {
    if (wb.Workbook?.Sheets?.[i]?.Hidden) continue;
    const ws = wb.Sheets[name];
    if (!ws || !ws['!ref']) continue;
    await progress(t('officeSheet', { name }));
    const { host, done } = officeHost();
    try {
      host.innerHTML = `<div class="xl-sheet" dir="${rtl ? 'rtl' : 'auto'}"><div class="xl-name">${esc(name)}</div>${XLSX.utils.sheet_to_html(ws, { header: '', footer: '' })}</div>`;
      const box = host.firstChild;
      box.querySelectorAll('td').forEach(td => { if (/^[-+]?[\d.,٠-٩]+%?$/.test(td.textContent.trim())) td.style.textAlign = 'end'; td.dir = 'auto'; });
      if (!box.querySelector('td')?.textContent && box.textContent.trim() === name) continue;
      const W = box.scrollWidth, H = box.scrollHeight;
      const land = W > 760; const pw = land ? 842 : 595, ph = land ? 595 : 842, m = 28;
      const contentW = (pw - m * 2) / PX2PT; // px available
      const fit = Math.min(1, contentW / W);
      const scale = Math.min(2.5, 2 * fit) || 1;
      const canvas = await snapEl(box, scale, W, H);
      const pxPerPt = canvas.width / (W * fit * PX2PT); // canvas pixels per PDF point
      for (const part of cutCanvas(canvas, Math.round((ph - m * 2) * pxPerPt))) {
        await addCanvasPage(doc, pieceCanvas(canvas, part.y, part.h), pw, ph, { x: rtl ? pw - m - W * fit * PX2PT : m, y: m, w: W * fit * PX2PT, h: part.h / pxPerPt });
        pages++;
      }
    } finally { done(); }
  }
  if (!pages) throw new Error(t('officeEmpty'));
}

/* PowerPoint -> PDF: a small renderer for slides (text, pictures, shapes, tables, backgrounds) */
const kidsOf = (el, name) => el ? [...el.children].filter(c => c.localName === name) : [];
const kidOf = (el, name) => kidsOf(el, name)[0] || null;
const pathOf = (el, ...names) => names.reduce((e, n) => kidOf(e, n), el);
const rAttr = (el, name) => el ? ([...el.attributes].find(a => a.localName === name && a.prefix === 'r')?.value ?? null) : null;
const num = (v, d = 0) => (v === null || v === undefined || v === '') ? d : +v;
function hexMix(hex, fn) { const n = parseInt(hex, 16); return fn([(n >> 16) & 255, (n >> 8) & 255, n & 255]); }
function applyColorMods(hex, el) {
  let [r, g, b] = hexMix(hex, x => x); let alpha = 1;
  const toHsl = () => { const R = r / 255, G = g / 255, B = b / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B); let hh = 0, s = 0; const l = (mx + mn) / 2; if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); hh = mx === R ? (G - B) / d + (G < B ? 6 : 0) : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; hh /= 6; } return [hh, s, l]; };
  const fromHsl = (hh, s, l) => { const f = (p, q, t2) => { if (t2 < 0) t2 += 1; if (t2 > 1) t2 -= 1; return t2 < 1 / 6 ? p + (q - p) * 6 * t2 : t2 < 1 / 2 ? q : t2 < 2 / 3 ? p + (q - p) * (2 / 3 - t2) * 6 : p; }; if (!s) { r = g = b = Math.round(l * 255); return; } const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; r = Math.round(f(p, q, hh + 1 / 3) * 255); g = Math.round(f(p, q, hh) * 255); b = Math.round(f(p, q, hh - 1 / 3) * 255); };
  for (const m of el ? [...el.children] : []) {
    const v = num(m.getAttribute('val')) / 100000;
    if (m.localName === 'lumMod' || m.localName === 'lumOff') { const [hh, s, l] = toHsl(); fromHsl(hh, s, Math.min(1, Math.max(0, m.localName === 'lumMod' ? l * v : l + v))); }
    else if (m.localName === 'tint') { r = Math.round(r + (255 - r) * (1 - v)); g = Math.round(g + (255 - g) * (1 - v)); b = Math.round(b + (255 - b) * (1 - v)); }
    else if (m.localName === 'shade') { r = Math.round(r * v); g = Math.round(g * v); b = Math.round(b * v); }
    else if (m.localName === 'alpha') alpha = v;
  }
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha.toFixed(2)})` : `rgb(${r},${g},${b})`;
}
function pptColor(holder, theme, phClr) {
  if (!holder) return null;
  for (const c of holder.children) {
    if (c.localName === 'srgbClr') return applyColorMods(c.getAttribute('val'), c);
    if (c.localName === 'sysClr') return applyColorMods(c.getAttribute('lastClr') || '000000', c);
    if (c.localName === 'schemeClr') { const v = c.getAttribute('val'); const base = v === 'phClr' ? (phClr || '000000') : theme.colors[{ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[v] || v] || '000000'; return applyColorMods(base, c); }
    if (c.localName === 'prstClr') { const named = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080' }; return applyColorMods(named[c.getAttribute('val')] || '000000', c); }
  }
  return null;
}
function pptFill(spPr, theme, styleEl) {
  if (spPr) {
    if (kidOf(spPr, 'noFill')) return 'transparent';
    const sf = kidOf(spPr, 'solidFill'); if (sf) return pptColor(sf, theme);
    const gf = kidOf(spPr, 'gradFill'); if (gf) { const stops = kidsOf(pathOf(gf, 'gsLst'), 'gs').map(gs => `${pptColor(gs, theme)} ${num(gs.getAttribute('pos')) / 1000}%`); const ang = num(kidOf(gf, 'lin')?.getAttribute('ang'), 5400000) / 60000; return stops.length ? `linear-gradient(${ang + 90}deg, ${stops.join(',')})` : null; }
  }
  const ref = pathOf(styleEl, 'fillRef'); if (ref && num(ref.getAttribute('idx')) > 0) return pptColor(ref, theme);
  return null;
}

async function pptxToPdf(buf, doc) {
  await needOffice('html2canvas-pro.min.js');
  const zip = await JSZip.loadAsync(buf);
  const xml = async p => { const f = zip.file(p); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const resolve = (dir, target) => { if (target.startsWith('/')) return target.slice(1); const parts = (dir + '/' + target).split('/'); const out = []; for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return out.join('/'); };
  const relsOf = async p => { const dir = p.slice(0, p.lastIndexOf('/')), name = p.slice(p.lastIndexOf('/') + 1); const d = await xml(`${dir}/_rels/${name}.rels`); const m = {}; if (d) for (const r of d.getElementsByTagNameNS('*', 'Relationship')) m[r.getAttribute('Id')] = { target: r.getAttribute('TargetMode') === 'External' ? null : resolve(dir, r.getAttribute('Target')), type: r.getAttribute('Type') }; return m; };
  const pres = await xml('ppt/presentation.xml');
  if (!pres) throw new Error(t('officeBad'));
  const sz = pathOf(pres.documentElement, 'sldSz');
  const CX = num(sz?.getAttribute('cx'), 9144000), CY = num(sz?.getAttribute('cy'), 6858000);
  const presRels = await relsOf('ppt/presentation.xml');
  const slidePaths = kidsOf(pathOf(pres.documentElement, 'sldIdLst'), 'sldId').map(s => presRels[rAttr(s, 'id')]?.target).filter(Boolean);
  if (!slidePaths.length) throw new Error(t('officeEmpty'));
  const themeCache = new Map(), media = new Map(), docs = new Map();
  const cached = async p => { if (!docs.has(p)) docs.set(p, { doc: await xml(p), rels: await relsOf(p) }); return docs.get(p); };
  const mediaUrl = async p => {
    if (!p) return null;
    if (!media.has(p)) { const f = zip.file(p); if (!f) return null; const ext = p.split('.').pop().toLowerCase(); const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', webp: 'image/webp' }[ext]; if (!type) return null; media.set(p, URL.createObjectURL(new Blob([await f.async('uint8array')], { type }))); }
    return media.get(p);
  };
  const W = 1280, S = W / CX, H = Math.round(CY * S); // pixels per EMU
  const pt = v => v * 12700 * S; // points -> px
  try {
    let n = 0;
    for (const sp of slidePaths) {
      await progress(t('officeSlide', { n: ++n, total: slidePaths.length }));
      const slide = await cached(sp);
      const layoutPath = Object.values(slide.rels).find(r => /slideLayout$/.test(r.type))?.target;
      const layout = layoutPath ? await cached(layoutPath) : { doc: null, rels: {} };
      const masterPath = Object.values(layout.rels).find(r => /slideMaster$/.test(r.type))?.target;
      const master = masterPath ? await cached(masterPath) : { doc: null, rels: {} };
      const themePath = Object.values(master.rels).find(r => /theme$/.test(r.type))?.target;
      if (!themeCache.has(themePath)) {
        const th = themePath ? await xml(themePath) : null; const colors = {}; const fonts = {};
        const cs = th?.getElementsByTagNameNS('*', 'clrScheme')[0];
        for (const c of cs ? cs.children : []) { const v = c.firstElementChild; colors[c.localName] = v?.localName === 'sysClr' ? (v.getAttribute('lastClr') || (v.getAttribute('val') === 'window' ? 'FFFFFF' : '000000')) : (v?.getAttribute('val') || '000000'); }
        const fs = th?.getElementsByTagNameNS('*', 'fontScheme')[0];
        fonts.major = pathOf(fs, 'majorFont', 'latin')?.getAttribute('typeface') || 'Calibri'; fonts.minor = pathOf(fs, 'minorFont', 'latin')?.getAttribute('typeface') || 'Calibri';
        themeCache.set(themePath, { colors, fonts });
      }
      const theme = themeCache.get(themePath);
      const tree = d => pathOf(d?.documentElement, 'cSld', 'spTree');
      const phOf = el => pathOf(el, 'nvSpPr', 'nvPr', 'ph') || pathOf(el, 'nvPicPr', 'nvPr', 'ph') || pathOf(el, 'nvGraphicFramePr', 'nvPr', 'ph');
      const phList = d => kidsOf(tree(d), 'sp').map(el => ({ el, ph: phOf(el) })).filter(x => x.ph);
      const findPh = (list, ph) => {
        const type = ph.getAttribute('type') || 'body', idx = ph.getAttribute('idx');
        const norm = x => ({ ctrTitle: 'title', subTitle: 'body', obj: 'body' }[x] || x);
        return (idx !== null && list.find(x => x.ph.getAttribute('idx') === idx)) || list.find(x => (x.ph.getAttribute('type') || 'body') === type) || list.find(x => norm(x.ph.getAttribute('type') || 'body') === norm(type)) || null;
      };
      const layoutPh = phList(layout.doc), masterPh = phList(master.doc);
      const txStyles = pathOf(master.doc?.documentElement, 'txStyles');

      const box = h(`<div class="ppt-slide" style="width:${W}px;height:${H}px"></div>`);
      // background
      let bg = null;
      for (const d of [slide.doc, layout.doc, master.doc]) {
        const b = pathOf(d?.documentElement, 'cSld', 'bg'); if (!b) continue;
        const pr = kidOf(b, 'bgPr'), ref = kidOf(b, 'bgRef');
        const blip = pr && pathOf(pr, 'blipFill', 'blip');
        if (blip) { const rels = d === slide.doc ? slide.rels : d === layout.doc ? layout.rels : master.rels; const u = await mediaUrl(rels[rAttr(blip, 'embed')]?.target); if (u) { bg = `url("${u}") center/cover`; break; } }
        bg = pr ? pptFill(pr, theme) : ref ? pptColor(ref, theme) : null; if (bg) break;
      }
      box.style.background = bg || '#' + (theme.colors.lt1 || 'FFFFFF');

      const xf = (x, ctx) => ctx.map(x);
      const drawTree = async (treeEl, rels, ctx, srcName) => {
        for (const el of treeEl ? treeEl.children : []) {
          const ph = phOf(el);
          if (srcName !== 'slide' && ph) continue; // prompts like "Click to add title" are not content
          const nm = el.localName;
          if (nm === 'grpSp') {
            const g = pathOf(el, 'grpSpPr', 'xfrm'); if (!g) { await drawTree(el, rels, ctx, srcName); continue; }
            const off = kidOf(g, 'off'), ext = kidOf(g, 'ext'), co = kidOf(g, 'chOff'), ce = kidOf(g, 'chExt');
            const ox = num(off?.getAttribute('x')), oy = num(off?.getAttribute('y')), ex = num(ext?.getAttribute('cx'), 1), ey = num(ext?.getAttribute('cy'), 1);
            const cx = num(co?.getAttribute('x')), cy = num(co?.getAttribute('y')), cex = num(ce?.getAttribute('cx'), ex) || 1, cey = num(ce?.getAttribute('cy'), ey) || 1;
            const inner = { map: r => ctx.map({ x: ox + (r.x - cx) * ex / cex, y: oy + (r.y - cy) * ey / cey, w: r.w * ex / cex, h: r.h * ey / cey }) };
            await drawTree(el, rels, inner, srcName); continue;
          }
          if (!['sp', 'pic', 'cxnSp', 'graphicFrame'].includes(nm)) continue;
          const spPr = kidOf(el, 'spPr');
          let xfrm = pathOf(spPr, 'xfrm') || (nm === 'graphicFrame' ? kidOf(el, 'xfrm') : null);
          const lph = ph && findPh(layoutPh, ph), mph = ph && findPh(masterPh, ph);
          if (!xfrm && lph) xfrm = pathOf(lph.el, 'spPr', 'xfrm');
          if (!xfrm && mph) xfrm = pathOf(mph.el, 'spPr', 'xfrm');
          if (!xfrm) continue;
          const off = kidOf(xfrm, 'off'), ext = kidOf(xfrm, 'ext');
          const r = xf({ x: num(off?.getAttribute('x')), y: num(off?.getAttribute('y')), w: num(ext?.getAttribute('cx')), h: num(ext?.getAttribute('cy')) }, ctx);
          const el2 = document.createElement('div'); el2.className = 'ppt-sp';
          Object.assign(el2.style, { left: r.x * S + 'px', top: r.y * S + 'px', width: r.w * S + 'px', height: r.h * S + 'px' });
          const rot = num(xfrm.getAttribute('rot')) / 60000, fh = xfrm.getAttribute('flipH') === '1', fv = xfrm.getAttribute('flipV') === '1';
          if (rot || fh || fv) el2.style.transform = `rotate(${rot}deg)${fh ? ' scaleX(-1)' : ''}${fv ? ' scaleY(-1)' : ''}`;
          const styleEl = kidOf(el, 'style');
          const prst = pathOf(spPr, 'prstGeom')?.getAttribute('prst') || 'rect';
          const ln = kidOf(spPr, 'ln'); let lineColor = null, lineW = 0;
          if (ln && !kidOf(ln, 'noFill')) { lineColor = pptColor(kidOf(ln, 'solidFill'), theme) || (pathOf(styleEl, 'lnRef') ? pptColor(pathOf(styleEl, 'lnRef'), theme) : null); lineW = Math.max(1, num(ln.getAttribute('w'), 12700) * S); }
          else if (!ln && pathOf(styleEl, 'lnRef') && num(pathOf(styleEl, 'lnRef').getAttribute('idx')) > 0) { lineColor = pptColor(pathOf(styleEl, 'lnRef'), theme); lineW = Math.max(1, 12700 * S); }
          if (nm === 'cxnSp' || prst === 'line' || /Connector/.test(prst)) {
            if (lineColor) el2.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 ${Math.max(1, r.w * S)} ${Math.max(1, r.h * S)}" preserveAspectRatio="none" style="overflow:visible"><line x1="0" y1="0" x2="${r.w * S}" y2="${r.h * S}" stroke="${lineColor}" stroke-width="${lineW}"/></svg>`;
            box.appendChild(el2); continue;
          }
          if (nm === 'pic') {
            const blip = pathOf(el, 'blipFill', 'blip'); const u = await mediaUrl(rels[rAttr(blip, 'embed')]?.target);
            if (u) {
              const sr = pathOf(el, 'blipFill', 'srcRect'); const l = num(sr?.getAttribute('l')) / 1e5, tp = num(sr?.getAttribute('t')) / 1e5, rr = num(sr?.getAttribute('r')) / 1e5, b = num(sr?.getAttribute('b')) / 1e5;
              const iw = 100 / Math.max(0.05, 1 - l - rr), ih = 100 / Math.max(0.05, 1 - tp - b);
              el2.style.overflow = 'hidden';
              el2.innerHTML = `<img src="${u}" alt="" style="position:absolute;width:${iw}%;height:${ih}%;left:${-l * iw}%;top:${-tp * ih}%">`;
              if (prst === 'ellipse') el2.style.borderRadius = '50%';
            }
            box.appendChild(el2); continue;
          }
          if (nm === 'graphicFrame') {
            const tbl = el.getElementsByTagNameNS('*', 'tbl')[0];
            if (tbl) {
              const cols = kidsOf(pathOf(tbl, 'tblGrid'), 'gridCol').map(c => num(c.getAttribute('w')) * S);
              const rows = kidsOf(tbl, 'tr').map(tr => `<tr style="height:${num(tr.getAttribute('h')) * S}px">${kidsOf(tr, 'tc').filter(tc => tc.getAttribute('hMerge') !== '1' && tc.getAttribute('vMerge') !== '1').map(tc => {
                const fill = pptFill(kidOf(tc, 'tcPr'), theme);
                return `<td ${tc.getAttribute('gridSpan') ? `colspan="${tc.getAttribute('gridSpan')}"` : ''} ${tc.getAttribute('rowSpan') ? `rowspan="${tc.getAttribute('rowSpan')}"` : ''} style="${fill ? `background:${fill};` : ''}">${textHtml(kidOf(tc, 'txBody'), null, 'other')}</td>`;
              }).join('')}</tr>`).join('');
              el2.innerHTML = `<table class="ppt-tbl"><colgroup>${cols.map(w => `<col style="width:${w}px">`).join('')}</colgroup>${rows}</table>`;
            }
            box.appendChild(el2); continue;
          }
          // ordinary shape
          const fill = pptFill(spPr, theme, styleEl);
          if (fill && fill !== 'transparent') el2.style.background = fill;
          if (lineColor) el2.style.border = `${lineW}px solid ${lineColor}`;
          if (prst === 'ellipse') el2.style.borderRadius = '50%';
          else if (prst === 'roundRect') el2.style.borderRadius = Math.min(r.w, r.h) * S * 0.17 + 'px';
          const phType = ph ? (ph.getAttribute('type') || 'body') : null;
          const cat = !ph ? 'other' : /title/i.test(phType) ? 'title' : ['dt', 'ftr', 'sldNum'].includes(phType) ? 'other' : 'body';
          const body = kidOf(el, 'txBody');
          if (body) el2.innerHTML += textHtml(body, [lph?.el, mph?.el], cat, pptColor(pathOf(styleEl, 'fontRef'), theme));
          box.appendChild(el2);
        }
      };
      // Text with PowerPoint's inheritance: shape -> layout placeholder -> master placeholder -> master text styles
      function textHtml(body, inherit, cat, styleColor) {
        if (!body) return '';
        const bp = kidOf(body, 'bodyPr'); const fit = kidOf(bp, 'normAutofit'); const fs = num(fit?.getAttribute('fontScale'), 100000) / 100000;
        const anchorOf = b => kidOf(b, 'bodyPr')?.getAttribute('anchor');
        const anchor = bp?.getAttribute('anchor') || (inherit || []).map(e => anchorOf(kidOf(e, 'txBody'))).find(Boolean) || (cat === 'title' ? 'ctr' : 't');
        const ins = k => num(bp?.getAttribute(k), k === 'lIns' || k === 'rIns' ? 91440 : 45720) * S;
        const lists = [kidOf(body, 'lstStyle'), ...(inherit || []).filter(Boolean).map(e => pathOf(e, 'txBody', 'lstStyle')), txStyles && kidOf(txStyles, { title: 'titleStyle', body: 'bodyStyle', other: 'otherStyle' }[cat])];
        const lvlPr = lvl => lists.map(l => kidOf(l, `lvl${lvl + 1}pPr`)).filter(Boolean);
        const pick = (chain, fn) => { for (const c of chain) { const v = fn(c); if (v !== null && v !== undefined) return v; } return null; };
        const font = cat === 'title' ? theme.fonts.major : theme.fonts.minor;
        let html = '';
        for (const p of kidsOf(body, 'p')) {
          const pPr = kidOf(p, 'pPr'); const lvl = num(pPr?.getAttribute('lvl'));
          const chain = [pPr, ...lvlPr(lvl)].filter(Boolean);
          const algn = pick(chain, c => c.getAttribute('algn')) || 'l';
          const rtl = pick(chain, c => c.getAttribute('rtl')) === '1';
          const marL = num(pick(chain, c => c.getAttribute('marL'))) * S, indent = num(pick(chain, c => c.getAttribute('indent'))) * S;
          const bu = pick(chain, c => kidOf(c, 'buNone') ? '' : kidOf(c, 'buChar') ? kidOf(c, 'buChar').getAttribute('char') : kidOf(c, 'buAutoNum') ? '•' : null);
          const lnPct = pick(chain, c => pathOf(c, 'lnSpc', 'spcPct')?.getAttribute('val'));
          const before = pick(chain, c => pathOf(c, 'spcBef', 'spcPts')?.getAttribute('val'));
          const defR = chain.map(c => kidOf(c, 'defRPr')).filter(Boolean);
          let runs = '', firstSize = null;
          const runs0 = [...p.children].filter(c => ['r', 'br', 'fld'].includes(c.localName));
          for (const r of runs0) {
            if (r.localName === 'br') { runs += '<br>'; continue; }
            const rPr = kidOf(r, 'rPr'); const rc = [rPr, ...defR].filter(Boolean);
            const size = num(pick(rc, c => c.getAttribute('sz')), cat === 'title' ? 4400 : 1800) / 100 * fs;
            firstSize = firstSize || size;
            const b = pick(rc, c => c.getAttribute('b')) === '1', it = pick(rc, c => c.getAttribute('i')) === '1', u = (pick(rc, c => c.getAttribute('u')) || 'none') !== 'none';
            const near = [rPr, kidOf(pPr, 'defRPr'), kidOf(kidOf(lists[0], `lvl${lvl + 1}pPr`), 'defRPr')].filter(Boolean);
            const color = pick(near, c => pptColor(kidOf(c, 'solidFill'), theme)) || styleColor || pick(rc, c => pptColor(kidOf(c, 'solidFill'), theme)) || '#' + (theme.colors.dk1 || '000000');
            const face = pick(rc, c => kidOf(c, 'latin')?.getAttribute('typeface'));
            const fam = face && !face.startsWith('+') ? face : face === '+mj-lt' ? theme.fonts.major : face === '+mn-lt' ? theme.fonts.minor : font;
            runs += `<span style="font-size:${pt(size)}px;color:${color};font-family:'${esc(fam)}',Calibri,Arial,sans-serif;${b ? 'font-weight:700;' : ''}${it ? 'font-style:italic;' : ''}${u ? 'text-decoration:underline;' : ''}">${esc(kidOf(r, 't')?.textContent || '')}</span>`;
          }
          const endSize = num(pick([kidOf(p, 'endParaRPr'), ...defR].filter(Boolean), c => c.getAttribute('sz')), cat === 'title' ? 4400 : 1800) / 100 * fs;
          const fsz = pt(firstSize || endSize);
          const bullet = bu && runs ? `<span class="ppt-bu" style="width:${Math.max(0, -indent)}px;margin-inline-start:${indent}px">${esc(bu)}</span>` : '';
          html += `<div class="ppt-p" dir="${rtl ? 'rtl' : 'auto'}" style="text-align:${{ ctr: 'center', r: 'right', just: 'justify', l: rtl ? 'right' : 'left' }[algn] || 'left'};padding-inline-start:${marL + (bullet ? 0 : 0)}px;${!bullet && indent ? `text-indent:${indent}px;` : ''}font-size:${fsz}px;line-height:${lnPct ? num(lnPct) / 100000 * 1.2 * fs : 1.2};${before ? `margin-top:${pt(num(before) / 100)}px;` : ''}">${bullet}${runs || '&#8203;'}</div>`;
        }
        return `<div class="ppt-tx" style="padding:${ins('tIns')}px ${ins('rIns')}px ${ins('bIns')}px ${ins('lIns')}px;justify-content:${{ t: 'flex-start', ctr: 'center', b: 'flex-end' }[anchor] || 'flex-start'}">${html}</div>`;
      }
      const ident = { map: r => r };
      const show = d => d?.documentElement?.getAttribute('showMasterSp') !== '0';
      if (show(slide.doc) && show(layout.doc)) await drawTree(tree(master.doc), master.rels, ident, 'master');
      if (show(slide.doc)) await drawTree(tree(layout.doc), layout.rels, ident, 'layout');
      await drawTree(tree(slide.doc), slide.rels, ident, 'slide');

      const { host, done } = officeHost(W);
      try {
        host.appendChild(box);
        await Promise.all([...box.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
        await document.fonts?.ready;
        const canvas = await snapEl(box, 1.5, W, H);
        await addCanvasPage(doc, canvas, CX / 12700, CY / 12700);
      } finally { done(); }
    }
  } finally { for (const u of media.values()) URL.revokeObjectURL(u); }
}

const OFFICE_ACCEPT = '.docx,.xlsx,.xlsm,.xls,.ods,.csv,.pptx';
async function officeToPdf(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const buf = await file.arrayBuffer();
  const doc = await PDFDocument.create();
  try {
    if (ext === 'docx') await docxToPdf(buf, doc);
    else if (['xlsx', 'xlsm', 'xls', 'ods', 'csv'].includes(ext)) await xlsxToPdf(buf, doc);
    else if (ext === 'pptx') await pptxToPdf(buf, doc);
    else throw new Error(t('officeOld', { name: file.name }));
  } catch (e) {
    if (e.message && (e.message === t('officeOld', { name: file.name }) || e.message === t('officeEmpty') || e.message === t('loadFailed'))) throw e;
    console.error(e); throw new Error(t('officeBadFile', { name: file.name }));
  }
  doc.setTitle(baseName(file.name));
  return doc.save();
}

/* Word, Excel, PowerPoint -> PDF */
function toolOffice2Pdf() {
  const v = toolShell('office2pdf'); v.zipName = 'converted.zip';
  const body = v.querySelector('.body');
  const items = [];
  const add = fs => { for (const f of fs) items.push({ name: f.name, meta: fmtSize(f.size), file: f }); render(); };
  const render = () => {
    body.innerHTML = '';
    if (!items.length) body.appendChild(dropZone({ accept: OFFICE_ACCEPT, multiple: true, label: t('chooseOffice'), onFiles: add }));
    else {
      body.appendChild(fileList(items, render));
      const row = h('<div class="btn-row"></div>');
      row.appendChild(addMoreButton(OFFICE_ACCEPT, add));
      const go = h(`<button class="btn primary">${esc(t('convertBtn'))}</button>`); row.appendChild(go);
      body.appendChild(row);
      go.addEventListener('click', () => run(v, async () => {
        const outs = [];
        for (const it of items) { await progress(t('officeConverting', { name: it.name })); outs.push({ name: baseName(it.name) + '.pdf', data: await officeToPdf(it.file) }); }
        await showResult(v, outs);
      }));
    }
    body.appendChild(h(`<p class="hint">${esc(t('officeHint'))}</p>`));
  };
  render();
  return v;
}

/* PDF -> Word / Excel / PowerPoint */
/** Lines of text on a page: [{base, size, left, right, segs:[{text,left,right,bold,font}]}] */
async function pdfTextLines(js, n, gapK) {
  const a = await edAnalyse(js, n, gapK);
  const lines = [];
  for (const r of [...a.runs].sort((p, q) => p.base - q.base || p.left - q.left)) {
    const l = lines.find(x => Math.abs(x.base - r.base) < Math.max(x.size, r.size) * 0.35);
    if (l) { l.segs.push(r); l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); l.size = Math.max(l.size, r.size); }
    else lines.push({ base: r.base, size: r.size, left: r.left, right: r.right, segs: [r] });
  }
  for (const l of lines) { l.rtl = hasArabic(l.segs.map(s => s.text).join('')); l.segs.sort((p, q) => l.rtl ? q.left - p.left : p.left - q.left); }
  lines.sort((p, q) => p.base - q.base);
  return { lines, imgs: a.imgs, vw: a.vw, vh: a.vh };
}
const xmlEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
async function cropPageImage(js, n, r, vw) {
  const big = await renderPage(js, n, { scale: Math.min(3, 1400 / Math.max(r.w, r.h, 1)), maxSide: 4000 });
  const s = big.canvas.width / vw;
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(r.w * s)); c.height = Math.max(1, Math.round(r.h * s));
  c.getContext('2d').drawImage(big.canvas, Math.round(r.x * s), Math.round(r.y * s), c.width, c.height, 0, 0, c.width, c.height);
  const blob = await canvasBlob(c, 'image/jpeg', 0.88);
  return new Uint8Array(await blob.arrayBuffer());
}

async function pdfToDocx(js) {
  const zip = new JSZip(); const body = []; const rels = []; let imgId = 0;
  let pageW = 595, pageH = 842, marginL = 72;
  const fontName = f => ({ serif: 'Times New Roman', mono: 'Courier New' }[f] || 'Arial');
  const picXml = (rid, id, cxEmu, cyEmu) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cxEmu}" cy="${cyEmu}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const addPic = (bytes, wPt, hPt, maxW) => {
    const id = ++imgId, rid = 'rIdImg' + id;
    zip.file(`word/media/image${id}.jpeg`, bytes);
    rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${id}.jpeg"/>`);
    const k = Math.min(1, maxW / wPt);
    body.push(picXml(rid, id, Math.round(wPt * k * 12700), Math.round(hPt * k * 12700)));
  };
  for (let n = 1; n <= js.numPages; n++) {
    await progress(t('processingPage', { n, total: js.numPages }));
    const { lines, imgs, vw, vh } = await pdfTextLines(js, n);
    if (n === 1) { pageW = vw; pageH = vh; marginL = Math.max(36, Math.min(90, Math.min(...lines.map(l => l.left), 72))); }
    const contentW = pageW - marginL * 2;
    if (n > 1) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    if (!lines.length) { // a scanned page: keep it as a picture
      addPic(await cropPageImage(js, n, { x: 0, y: 0, w: vw, h: vh }, vw), vw, vh, contentW);
      continue;
    }
    // paragraphs and pictures in reading order
    const blocks = [];
    let para = null;
    for (const l of lines) {
      const prev = para && para.lines[para.lines.length - 1];
      const center = Math.abs((l.left + l.right) / 2 - vw / 2) < vw * 0.04 && l.left > vw * 0.15;
      const tabbed = l => l.segs.some((s, i) => i && (l.rtl ? l.segs[i - 1].left - s.right : s.left - l.segs[i - 1].right) > s.size * 1.5);
      const join = prev && !tabbed(l) && !tabbed(prev) && !para.center && !center && l.base - prev.base < prev.size * 1.8 && Math.abs(l.size - prev.size) < 1 && (l.rtl ? Math.abs(l.right - para.right) < l.size * 2 : Math.abs(l.left - para.left) < l.size * 2.5);
      if (join) { para.lines.push(l); para.right = Math.max(para.right, l.right); }
      else { para = { lines: [l], left: l.left, right: l.right, center, rtl: l.rtl, y: l.base - l.size, gap: prev ? l.base - prev.base - prev.size * 1.2 : 0 }; blocks.push(para); }
    }
    for (const r of imgs) blocks.push({ img: r, y: r.y });
    blocks.sort((p, q) => p.y - q.y);
    for (const b of blocks) {
      if (b.img) { addPic(await cropPageImage(js, n, b.img, vw), b.img.w, b.img.h, contentW); continue; }
      const runs = [];
      b.lines.forEach((l, li) => {
        if (li) runs.push({ text: ' ' });
        l.segs.forEach((s, si) => {
          if (si) { const gap = l.rtl ? l.segs[si - 1].left - s.right : s.left - l.segs[si - 1].right; runs.push(gap > s.size * 1.5 ? { tab: true } : { text: ' ' }); }
          runs.push({ text: s.text, size: s.size, bold: s.bold, font: s.font });
        });
      });
      const ind = !b.rtl && !b.center && b.left - marginL > 12 ? `<w:ind w:left="${Math.round((b.left - marginL) * 20)}"/>` : '';
      const before = Math.max(0, Math.min(400, Math.round(b.gap * 20)));
      body.push(`<w:p><w:pPr>${b.rtl ? '<w:bidi/>' : ''}<w:spacing w:before="${before}" w:after="0" w:line="${b.lines.length > 1 ? Math.round(Math.min(2, Math.max(1, (b.lines[1].base - b.lines[0].base) / b.lines[0].size / 1.15)) * 240) : 240}" w:lineRule="auto"/>${ind}${b.center ? '<w:jc w:val="center"/>' : ''}</w:pPr>${runs.map(r => r.tab ? '<w:r><w:tab/></w:r>' : r.size ? `<w:r><w:rPr><w:rFonts w:ascii="${fontName(r.font)}" w:hAnsi="${fontName(r.font)}" w:cs="${fontName(r.font)}"/>${r.bold ? '<w:b/><w:bCs/>' : ''}${b.rtl ? '<w:rtl/>' : ''}<w:sz w:val="${Math.max(2, Math.round(r.size * 2))}"/><w:szCs w:val="${Math.max(2, Math.round(r.size * 2))}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(r.text)}</w:t></w:r>` : `<w:r><w:t xml:space="preserve">${xmlEsc(r.text)}</w:t></w:r>`).join('')}</w:p>`);
    }
  }
  const land = pageW > pageH;
  body.push(`<w:sectPr><w:pgSz w:w="${Math.round(pageW * 20)}" w:h="${Math.round(pageH * 20)}"${land ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1000" w:right="${Math.round(marginL * 20)}" w:bottom="1000" w:left="${Math.round(marginL * 20)}" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr>`);
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`);
  zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

async function pdfToXlsx(js, oneSheet) {
  await needOffice('xlsx.full.min.js');
  const XLSX = window.XLSX; const wb = XLSX.utils.book_new();
  let all = [], anyRtl = false, anyText = false;
  const toVal = s => {
    const a = s.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/٬/g, ',');
    if (/^[-+(]?\$?[\d,]*\.?\d+\)?%?$/.test(a) && /\d/.test(a) && !/^0\d/.test(a)) { let n = +a.replace(/[,$()%+]/g, ''); if (/^\(.*\)$/.test(a)) n = -n; if (a.endsWith('%')) n /= 100; if (isFinite(n)) return n; }
    return s;
  };
  for (let n = 1; n <= js.numPages; n++) {
    await progress(t('processingPage', { n, total: js.numPages }));
    const { lines, vw } = await pdfTextLines(js, n, 0.6);
    if (!lines.length) continue; anyText = true;
    // find columns: bands of the page that text in many lines overlaps (works for left- and right-aligned cells)
    const rtl = lines.filter(l => l.rtl).length > lines.length / 2; anyRtl = anyRtl || rtl;
    // columns: learn the gaps between cells from the most common row shape, then sort every cell into them
    const counts = {}; lines.forEach(l => { if (l.segs.length > 1) counts[l.segs.length] = (counts[l.segs.length] || 0) + 1; });
    const k = +Object.keys(counts).sort((p, q) => counts[q] - counts[p] || q - p)[0] || 1;
    const med = a => { const v = [...a].sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
    const bounds = [];
    const ref = lines.filter(l => l.segs.length === k).map(l => [...l.segs].sort((p, q) => p.left - q.left));
    for (let i = 0; i < k - 1; i++) { const R = Math.max(...ref.map(sg => sg[i].right)), L = Math.min(...ref.map(sg => sg[i + 1].left)); bounds.push(R < L ? R + 0.5 : med(ref.map(sg => (sg[i].right + sg[i + 1].left) / 2))); }
    const colOf = sg => { const c = (sg.left + sg.right) / 2; const i = bounds.filter(b => b < c).length; return rtl ? k - 1 - i : i; };
    const cols = { length: k };
    const rows = lines.map(l => { const row = []; for (const s of l.segs) { const c = colOf(s); row[c] = row[c] ? row[c] + ' ' + s.text : s.text; } return Array.from(row, x => x === undefined ? '' : toVal(x)); });
    if (oneSheet) { all.push(...rows, []); continue; }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = Array.from({ length: cols.length }, (_, i) => ({ wch: Math.min(60, Math.max(6, ...rows.map(r => String(r[i] ?? '').length + 2))) }));
    XLSX.utils.book_append_sheet(wb, ws, t('page', { n }).slice(0, 31));
  }
  if (!anyText) throw new Error(t('noTextLayer'));
  if (oneSheet) { const ws = XLSX.utils.aoa_to_sheet(all); const w = Math.max(...all.map(r => r.length)); ws['!cols'] = Array.from({ length: w }, (_, i) => ({ wch: Math.min(60, Math.max(6, ...all.map(r => String(r[i] ?? '').length + 2))) })); XLSX.utils.book_append_sheet(wb, ws, 'PDF'); }
  if (anyRtl) wb.Workbook = { Views: [{ RTL: true }] };
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

async function pdfToPptx(js) {
  await needOffice('pptxgen.min.js');
  const pptx = new window.PptxGenJS();
  const first = await (await js.getPage(1)).getViewport({ scale: 1 });
  const W = first.width / 72, H = first.height / 72;
  pptx.defineLayout({ name: 'PDF', width: W, height: H }); pptx.layout = 'PDF';
  for (let n = 1; n <= js.numPages; n++) {
    await progress(t('processingPage', { n, total: js.numPages }));
    const r = await renderPage(js, n, { width: 1920 });
    const url = r.canvas.toDataURL('image/jpeg', 0.88);
    const k = Math.min(W / (r.width / 72), H / (r.height / 72)); const w = r.width / 72 * k, hh = r.height / 72 * k;
    const slide = pptx.addSlide();
    slide.addImage({ data: url, x: (W - w) / 2, y: (H - hh) / 2, w, h: hh });
    try { const tc = await (await js.getPage(n)).getTextContent(); const txt = tc.items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('').trim(); if (txt) slide.addNotes(txt); } catch {}
  }
  return pptx.write({ outputType: 'uint8array' });
}

function toolPdf2Office(id) {
  const v = toolShell(id);
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const ui = h(`<div style="margin-top:14px">
        ${id === 'pdf2excel' ? `<div class="field"><span>${esc(t('xlSheets'))}</span>${seg('sheets', [['page', t('xlPerPage')], ['one', t('xlOne')]], 'page')}</div>` : ''}
        <p class="hint">${esc(t('hint_' + id))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('convertBtn'))}</button></div></div>`);
    body.appendChild(ui);
    ui.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const name = baseName(file.name);
      if (id === 'pdf2word') await showResult(v, [{ name: name + '.docx', data: await pdfToDocx(js), type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }]);
      else if (id === 'pdf2excel') await showResult(v, [{ name: name + '.xlsx', data: new Uint8Array(await pdfToXlsx(js, val(ui, 'sheets') === 'one')), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }]);
      else await showResult(v, [{ name: name + '.pptx', data: await pdfToPptx(js), type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }]);
    }));
  });
  return v;
}

/* ---------------- Compare two PDFs ---------------- */
/** Words of a document with where they sit on the page (fractions, top-left origin). */
async function pdfWords(js) {
  const words = [];
  for (let n = 1; n <= js.numPages; n++) {
    await progress(t('renderingPage', { n, total: js.numPages }));
    const page = await js.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    for (const item of tc.items) {
      if (!item.str || !item.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
      const size = Math.hypot(tx[2], tx[3]);
      const flat = tx[0] > 0 && Math.abs(tx[1]) < 0.05 * tx[0];
      const cw = item.width * vp.scale / Math.max(1, item.str.length);
      const re = /\S+/g; let m;
      while ((m = re.exec(item.str))) {
        const w = { text: m[0].normalize('NFKC'), page: n };
        if (flat) { w.box = { x: (tx[4] + m.index * cw) / vp.width, y: (tx[5] - size) / vp.height, w: m[0].length * cw / vp.width, h: size * 1.25 / vp.height }; if (hasArabic(m[0])) { w.box.x = (tx[4] + item.width * vp.scale - (m.index + m[0].length) * cw) / vp.width; } }
        words.push(w);
      }
    }
    page.cleanup();
  }
  return words;
}
/** Myers diff on two arrays of strings. Returns [{t:'='|'-'|'+', i, j}] or null when the documents are too different. */
function diffWords(a, b, maxD = 4000) {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length; while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb), N = A.length, M = B.length;
  const out = []; for (let i = 0; i < s; i++) out.push({ t: '=', i, j: i });
  const mid = [];
  if (N || M) {
    const off = N + M + 1; const v = new Int32Array(2 * off + 1); const trace = [];
    let found = -1;
    for (let d = 0; d <= N + M; d++) {
      if (d > maxD) return null;
      trace.push(v.slice(off - d, off + d + 1));
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && A[x] === B[y]) { x++; y++; }
        v[off + k] = x;
        if (x >= N && y >= M) { found = d; break; }
      }
      if (found >= 0) break;
    }
    // walk back
    let x = N, y = M;
    for (let d = found; d > 0; d--) {
      const vv = trace[d], at = k => vv[k + d];
      const k = x - y;
      const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
      const px = at(prevK), py = px - prevK;
      while (x > px && y > py) { mid.push({ t: '=', i: s + x - 1, j: s + y - 1 }); x--; y--; }
      if (x === px) mid.push({ t: '+', j: s + y - 1 }); else mid.push({ t: '-', i: s + x - 1 });
      x = px; y = py;
    }
    while (x > 0 && y > 0) { mid.push({ t: '=', i: s + x - 1, j: s + y - 1 }); x--; y--; }
  }
  out.push(...mid.reverse());
  for (let i = ea, j = eb; i < a.length; i++, j++) out.push({ t: '=', i, j });
  return out;
}
/** Join neighbouring changed words on the same line into one box. */
function mergeBoxes(words) {
  const boxes = [];
  for (const w of words) {
    if (!w.box) continue;
    const last = boxes[boxes.length - 1];
    if (last && last.page === w.page && Math.abs(last.y - w.box.y) < w.box.h * 0.3 && w.box.x - (last.x + last.w) < 0.03 && w.box.x >= last.x - 0.01) { last.w = Math.max(last.w, w.box.x + w.box.w - last.x); }
    else boxes.push({ page: w.page, ...w.box });
  }
  return boxes;
}

function toolCompare() {
  const v = toolShell('compare'); v.zipName = 'compare.zip';
  const body = v.querySelector('.body');
  const picked = { a: null, b: null };
  const pick = (k, f) => { picked[k] = f; draw(); };
  const draw = () => {
    body.innerHTML = '';
    const grid = h('<div class="cmp-pick"></div>');
    for (const k of ['a', 'b']) {
      const col = h(`<div><div class="cmp-label">${esc(t(k === 'a' ? 'cmpOld' : 'cmpNew'))}</div></div>`);
      if (picked[k]) {
        const row = h(`<div class="file-list" style="margin:0"><li style="list-style:none"><span class="name">${esc(picked[k].name)}</span><span class="meta">${fmtSize(picked[k].size)}</span><button class="btn small">${esc(t('change'))}</button></li></div>`);
        row.querySelector('button').addEventListener('click', () => pick(k, null));
        col.appendChild(row);
      } else col.appendChild(dropZone({ accept: 'application/pdf,.pdf', multiple: k === 'a', label: t('chooseFile'), onFiles: fs => { if (fs.length > 1) { picked.a = fs[0]; picked.b = fs[1]; draw(); } else pick(k, fs[0]); } }));
      grid.appendChild(col);
    }
    body.appendChild(grid);
    if (picked.a && picked.b) {
      const go = h(`<div class="btn-row"><button class="btn primary">${esc(t('cmpBtn'))}</button></div>`);
      go.querySelector('button').addEventListener('click', () => run(v, () => compare(picked.a, picked.b)));
      body.appendChild(go);
    }
  };
  async function compare(fa, fb) {
    const [ba, bb] = [await readBytes(fa), await readBytes(fb)];
    const [ja, jb] = [await loadJs(ba), await loadJs(bb)];
    const wa = await pdfWords(ja), wb = await pdfWords(jb);
    await progress(t('cmpWorking'));
    let ops = null, note = '';
    if (!wa.length || !wb.length) note = t('cmpNoText');
    else { ops = diffWords(wa.map(w => w.text), wb.map(w => w.text)); if (!ops) note = t('cmpTooDifferent'); }
    const del = [], add = [], changes = [];
    if (ops) {
      let cur = null;
      for (const o of ops) {
        if (o.t === '=') { cur = null; continue; }
        if (!cur) { cur = { del: [], add: [] }; changes.push(cur); }
        if (o.t === '-') { del.push(wa[o.i]); cur.del.push(wa[o.i]); } else { add.push(wb[o.j]); cur.add.push(wb[o.j]); }
      }
    }
    const boxesA = mergeBoxes(del), boxesB = mergeBoxes(add);
    // ---- the comparison view ----
    body.innerHTML = '';
    const total = Math.max(ja.numPages, jb.numPages);
    const ui = h(`<div>
        <p class="cmp-sum">${esc(ops ? (changes.length ? t('cmpSummary', { n: changes.length, add: add.length, del: del.length }) : t('cmpSame')) : note)}</p>
        <div class="field"><span>${esc(t('cmpMode'))}</span>${seg('cmode', [['text', t('cmpText')], ['pix', t('cmpPixels')]], ops ? 'text' : 'pix')}</div>
        <p class="hint">${esc(t('cmpLegend'))}</p>
        <div class="pager"><button class="btn small" data-prev>${esc(t('prev'))}</button><span data-pn></span><button class="btn small" data-next>${esc(t('next'))}</button></div>
        <div class="cmp-panes">
          <div><div class="cmp-label">${esc(t('cmpOld'))}</div><div class="stage cmp-stage" data-s="a"><img alt=""><canvas class="cmp-pix"></canvas></div></div>
          <div><div class="cmp-label">${esc(t('cmpNew'))}</div><div class="stage cmp-stage" data-s="b"><img alt=""><canvas class="cmp-pix"></canvas></div></div>
        </div>
        <div class="btn-row" style="justify-content:center"><button class="btn primary" data-report>${esc(t('cmpReport'))}</button><button class="btn" data-again>${esc(t('startOver'))}</button></div>
        <div class="cmp-list"></div>
      </div>`);
    body.appendChild(ui);
    ui.querySelector('[data-again]').addEventListener('click', () => route(true));
    let cur = 1;
    const cache = new Map();
    const pageImg = async (js, n, key) => {
      if (n > js.numPages) return null;
      if (!cache.has(key + n)) { const r = await renderPage(js, n, { width: 1000 }); cache.set(key + n, { canvas: r.canvas, url: r.canvas.toDataURL('image/jpeg', 0.85) }); for (const k of cache.keys()) if (cache.size > 8 && !k.endsWith(String(n))) cache.delete(k); }
      return cache.get(key + n);
    };
    async function show(n) {
      cur = Math.min(total, Math.max(1, n));
      ui.querySelector('[data-pn]').textContent = `${cur} / ${total}`;
      ui.querySelector('[data-prev]').disabled = cur <= 1; ui.querySelector('[data-next]').disabled = cur >= total;
      busy(true);
      try {
        const [pa, pb] = [await pageImg(ja, cur, 'a'), await pageImg(jb, cur, 'b')];
        const mode = val(ui, 'cmode');
        for (const [k, p, boxes, cls] of [['a', pa, boxesA, 'del'], ['b', pb, boxesB, 'add']]) {
          const st = ui.querySelector(`[data-s=${k}]`); const img = st.querySelector('img'); const cv = st.querySelector('canvas');
          st.querySelectorAll('.cmp-mark').forEach(x => x.remove());
          st.classList.toggle('empty', !p);
          img.src = p ? p.url : 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
          cv.style.display = 'none';
          if (!p) continue;
          if (mode === 'text') for (const b of boxes.filter(x => x.page === cur)) { const m = h(`<div class="cmp-mark ${cls}"></div>`); placeRect(m, { x: b.x - 0.002, y: b.y, w: b.w + 0.004, h: b.h }); st.appendChild(m); }
        }
        if (mode === 'pix' && pa && pb) {
          // mark pixels that differ (pages are drawn at the same width)
          const A = pa.canvas, B = pb.canvas, W = Math.min(A.width, B.width), H = Math.min(A.height, B.height);
          const da = A.getContext('2d').getImageData(0, 0, W, H).data, db = B.getContext('2d').getImageData(0, 0, W, H).data;
          for (const [k, src] of [['a', A], ['b', B]]) {
            const cv = ui.querySelector(`[data-s=${k}] canvas`); cv.width = src.width; cv.height = src.height; cv.style.display = 'block';
            const ctx = cv.getContext('2d'); const out = ctx.createImageData(src.width, src.height);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
              const i = (y * W + x) * 4, o = (y * src.width + x) * 4;
              if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 90) { out.data[o] = k === 'a' ? 230 : 20; out.data[o + 1] = k === 'a' ? 30 : 170; out.data[o + 2] = k === 'a' ? 30 : 60; out.data[o + 3] = 150; }
            }
            ctx.putImageData(out, 0, 0);
          }
        }
      } finally { busy(false); }
    }
    ui.querySelector('[data-prev]').addEventListener('click', () => show(cur - 1));
    ui.querySelector('[data-next]').addEventListener('click', () => show(cur + 1));
    ui.querySelectorAll('[name=cmode]').forEach(r => r.addEventListener('change', () => show(cur)));
    // list of changes
    const list = ui.querySelector('.cmp-list');
    const snippet = ws => esc(ws.map(w => w.text).join(' ').slice(0, 160));
    changes.slice(0, 300).forEach((c, i) => {
      const pg = (c.add[0] || c.del[0]).page;
      const item = h(`<button class="cmp-item" type="button"><span class="cmp-n">${i + 1}</span><span>${c.del.length ? `<del>${snippet(c.del)}</del> ` : ''}${c.add.length ? `<ins>${snippet(c.add)}</ins>` : ''}</span><span class="meta">${esc(t('page', { n: pg }))}</span></button>`);
      item.addEventListener('click', () => { show(pg); ui.querySelector('.cmp-panes').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      list.appendChild(item);
    });
    // downloadable report: both versions side by side with the changes marked
    ui.querySelector('[data-report]').addEventListener('click', () => run(v, async () => {
      const out = await PDFDocument.create();
      const [la, lb] = [await loadLib(ba), await loadLib(bb)];
      const pa = la.getPages(), pb = lb.getPages();
      const red = rgb(0.9, 0.15, 0.15), green = rgb(0.1, 0.65, 0.25);
      const font = await out.embedFont(StandardFonts.Helvetica);
      for (let i = 0; i < total; i++) {
        await progress(t('processingPage', { n: i + 1, total }));
        const ea = pa[i] ? await out.embedPage(pa[i]) : null, eb = pb[i] ? await out.embedPage(pb[i]) : null;
        const wA = ea ? ea.width : (eb.width), hA = ea ? ea.height : eb.height, wB = eb ? eb.width : wA, hB = eb ? eb.height : hA;
        const gap = 24, top = 26, W = wA + wB + gap * 3, H = Math.max(hA, hB) + top + gap;
        const page = out.addPage([W, H]);
        page.drawText(`${fa.name.replace(/[^\x20-\x7E]/g, '?')}  |  ${i + 1}`, { x: gap, y: H - 18, size: 9, font, color: red });
        page.drawText(`${fb.name.replace(/[^\x20-\x7E]/g, '?')}  |  ${i + 1}`, { x: gap * 2 + wA, y: H - 18, size: 9, font, color: green });
        const place = [[ea, gap, wA, hA, boxesA, red], [eb, gap * 2 + wA, wB, hB, boxesB, green]];
        for (const [e, x0, w, hh, boxes, col] of place) {
          if (!e) continue;
          const y0 = H - top - hh;
          page.drawPage(e, { x: x0, y: y0 });
          page.drawRectangle({ x: x0, y: y0, width: w, height: hh, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.5 });
          for (const b of boxes.filter(x => x.page === i + 1)) page.drawRectangle({ x: x0 + b.x * w, y: y0 + hh - (b.y + b.h) * hh, width: b.w * w, height: b.h * hh, color: col, opacity: 0.3 });
        }
      }
      await showResult(v, [{ name: `compare-${baseName(fa.name)}-${baseName(fb.name)}.pdf`, data: await out.save() }]);
    }));
    await show(changes.length ? (changes[0].add[0] || changes[0].del[0]).page : 1);
  }
  draw();
  return v;
}

/* ---------------- home: search + recently used ---------------- */
function getRecent() { try { return JSON.parse(localStorage.getItem('recent') || '[]').filter(id => TOOLS.some(x => x.id === id)); } catch { return []; } }
function addRecent(id) { try { const r = [id, ...getRecent().filter(x => x !== id)].slice(0, 4); localStorage.setItem('recent', JSON.stringify(r)); } catch {} }
const toolCard = id => h(`<a class="tool-card" href="#${id}" data-id="${id}"><div class="ico">${ICONS[id]}</div><b>${esc(t('t_' + id))}</b><span>${esc(t('d_' + id))}</span></a>`);
const norm = s => String(s).toLowerCase().normalize('NFKC').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
function home() {
  const v = h(`<section>
      <div class="hero"><h1>${esc(t('heroTitle'))}</h1><p>${esc(t('heroSub'))}</p></div>
      <div data-off></div>
      <input class="tool-search" type="search" placeholder="${esc(t('searchTools'))}" aria-label="${esc(t('searchTools'))}">
      <div data-recent></div>
      <div class="grid" data-all></div>
      <p class="hint hidden" data-none>${esc(t('noToolsFound'))}</p></section>`);
  const recent = getRecent();
  if (recent.length) {
    const r = h(`<div style="margin-bottom:16px"><h3 class="sec-title">${esc(t('recentTools'))}</h3><div class="grid"></div></div>`);
    recent.forEach(id => r.querySelector('.grid').appendChild(toolCard(id)));
    v.querySelector('[data-recent]').appendChild(r);
  }
  renderOffline(v.querySelector('[data-off]'));
  const g = v.querySelector('[data-all]');
  for (const tool of TOOLS) g.appendChild(toolCard(tool.id));
  const input = v.querySelector('.tool-search');
  input.addEventListener('input', () => {
    const q = norm(input.value.trim());
    v.querySelector('[data-recent]').classList.toggle('hidden', !!q);
    let shown = 0;
    g.querySelectorAll('.tool-card').forEach(c => {
      const id = c.dataset.id;
      const hay = norm(['en', 'ar'].map(l => `${STRINGS[l]['t_' + id]} ${STRINGS[l]['d_' + id]}`).join(' ') + ' ' + id);
      const ok = !q || q.split(/\s+/).every(w => hay.includes(w));
      c.classList.toggle('hidden', !ok); if (ok) shown++;
    });
    v.querySelector('[data-none]').classList.toggle('hidden', shown > 0);
  });
  return v;
}

/* ---------------- "continue with another tool" ---------------- */
function addContinue(resultEl, file) {
  if (file.type !== 'application/pdf') return;
  const row = resultEl.querySelector('.btn-row');
  const btn = h(`<button class="btn" data-continue>${esc(t('continueWith'))}</button>`);
  row.appendChild(btn);
  btn.addEventListener('click', () => {
    if (resultEl.querySelector('.continue-list')) { resultEl.querySelector('.continue-list').remove(); return; }
    const list = h(`<div class="continue-list"><p class="hint">${esc(t('continueHint'))}</p><div class="chips"></div></div>`);
    for (const tool of TOOLS) {
      if (['img2pdf', 'scan'].includes(tool.id)) continue;
      const c = h(`<button class="chip">${ICONS[tool.id].replace('<svg', '<svg width="16" height="16"')}<span>${esc(t('t_' + tool.id))}</span></button>`);
      c.addEventListener('click', () => {
        incomingFiles = [file];
        if (location.hash.slice(1) === tool.id) route(true); else location.hash = tool.id;
      });
      list.querySelector('.chips').appendChild(c);
    }
    resultEl.appendChild(list);
  });
}

/* ---------------- Read PDF (viewer with search) ---------------- */
function toolView() {
  const v = toolShell('view');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const total = js.numPages;
    const ui = h(`<div style="margin-top:12px">
        <div class="search-row"><input type="search" name="q" placeholder="${esc(t('searchInPdf'))}" dir="auto"><button class="btn" data-find>${esc(t('find'))}</button></div>
        <div class="search-results hidden"></div>
        <div class="btn-row"><button class="btn small" data-zoom="-1">−</button><span data-zl style="align-self:center">100%</span><button class="btn small" data-zoom="1">+</button>
          <span class="hint" style="align-self:center;margin:0">${esc(t('pages', { n: total }))}</span></div>
        <div class="reader"></div></div>`);
    body.appendChild(ui);
    const reader = ui.querySelector('.reader');
    let zoom = 1;
    const sizes = [];
    for (let i = 1; i <= total; i++) { const pg = await js.getPage(i); const vp = pg.getViewport({ scale: 1 }); sizes.push([vp.width, vp.height]); }
    const rendered = new Map();
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) renderInto(e.target); }), { rootMargin: '600px' });
    let queue = Promise.resolve();
    function renderInto(el) {
      const n = +el.dataset.p; const want = Math.round(el.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      if ((rendered.get(n) || 0) >= want) return;
      rendered.set(n, want);
      queue = queue.then(async () => { const { canvas } = await renderPage(js, n, { width: want }); el.querySelector('img').src = canvas.toDataURL('image/jpeg', 0.85); }).catch(console.error);
    }
    function layout() {
      reader.innerHTML = '';
      reader.style.setProperty('--zoom', zoom);
      ui.querySelector('[data-zl]').textContent = Math.round(zoom * 100) + '%';
      rendered.clear();
      sizes.forEach(([w, hh], i) => {
        const el = h(`<div class="rpage" data-p="${i + 1}" style="aspect-ratio:${w}/${hh}"><img alt=""><span class="num">${i + 1}</span></div>`);
        reader.appendChild(el); io.observe(el);
      });
    }
    ui.querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => { zoom = Math.min(3, Math.max(0.5, zoom + 0.25 * +b.dataset.zoom)); layout(); }));
    let texts = null;
    async function find() {
      const q = norm(ui.querySelector('[name=q]').value.trim());
      const box = ui.querySelector('.search-results');
      if (!q) { box.classList.add('hidden'); return; }
      busy(true);
      try {
        if (!texts) { texts = []; for (let i = 1; i <= total; i++) { await progress(t('processingPage', { n: i, total })); const tc = await (await js.getPage(i)).getTextContent(); texts.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('')); } }
      } finally { busy(false); }
      const hits = [];
      texts.forEach((tx, i) => {
        const n = norm(tx); let k = n.indexOf(q);
        while (k >= 0 && hits.length < 200) { hits.push({ page: i + 1, snip: tx.slice(Math.max(0, k - 30), k + q.length + 30).replace(/\s+/g, ' ') }); k = n.indexOf(q, k + q.length); }
      });
      box.classList.remove('hidden'); box.innerHTML = '';
      box.appendChild(h(`<p class="hint" style="margin:0 0 6px">${esc(hits.length ? t('foundN', { n: hits.length }) : t('notFound'))}</p>`));
      hits.forEach(hit => {
        const b = h(`<button class="hit"><b>${esc(t('page', { n: hit.page }))}</b> <span dir="auto">…${esc(hit.snip)}…</span></button>`);
        b.addEventListener('click', () => {
          const el = reader.querySelector(`[data-p="${hit.page}"]`); el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          reader.querySelectorAll('.rpage.hl').forEach(x => x.classList.remove('hl')); el.classList.add('hl');
        });
        box.appendChild(b);
      });
    }
    ui.querySelector('[data-find]').addEventListener('click', find);
    ui.querySelector('[name=q]').addEventListener('keydown', e => { if (e.key === 'Enter') find(); });
    layout();
  });
  return v;
}

/* Draw an embedded page into a cell, keeping its on-screen orientation. */
function drawEmbeddedFit(page, emb, rot, cx, cy, cw, ch) {
  rot = ((rot % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const vw = swap ? emb.height : emb.width, vh = swap ? emb.width : emb.height;
  const s = Math.min(cw / vw, ch / vh); const dw = vw * s, dh = vh * s;
  const left = cx - dw / 2, right = cx + dw / 2, bottom = cy - dh / 2, top = cy + dh / 2;
  const [x, y] = rot === 90 ? [left, top] : rot === 180 ? [right, top] : rot === 270 ? [right, bottom] : [left, bottom];
  page.drawPage(emb, { x, y, width: emb.width * s, height: emb.height * s, rotate: degrees(-rot) });
}

/* Pages per sheet / booklet */
function toolNup() {
  const v = toolShell('nup');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const src = await loadLib(bytes);
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: src.getPageCount() }))}</p>
        <div class="field" style="margin-top:12px"><span>${esc(t('layout'))}</span>${seg('mode', [['2', t('nup2')], ['4', t('nup4')], ['booklet', t('booklet')]], '2')}</div>
        <div class="opts">
          <div class="field"><span>${esc(t('pageSize'))}</span>${seg('paper', [['a4', 'A4'], ['letter', 'Letter']], 'a4')}</div>
        </div>
        <label class="check" style="margin-top:12px"><input type="checkbox" name="lines"> ${esc(t('drawLines'))}</label>
        <label class="check" style="margin-top:8px" data-rtl><input type="checkbox" name="rtl" ${lang === 'ar' ? 'checked' : ''}> ${esc(t('rtlBinding'))}</label>
        <p class="hint" data-bhint>${esc(t('bookletHint'))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('makePdf'))}</button></div></div>`);
    const sync = () => { const b = val(opts, 'mode') === 'booklet'; opts.querySelector('[data-bhint]').classList.toggle('hidden', !b); };
    opts.addEventListener('change', sync); sync();
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const mode = val(opts, 'mode'), rtl = opts.querySelector('[name=rtl]').checked, lines = opts.querySelector('[name=lines]').checked;
      let [W, H] = val(opts, 'paper') === 'a4' ? [595.28, 841.89] : [612, 792];
      const out = await PDFDocument.create();
      const srcPages = src.getPages();
      const embs = await out.embedPages(srcPages);
      const rots = srcPages.map(p => p.getRotation().angle);
      let order = srcPages.map((_, i) => i);
      let per = mode === '4' ? 4 : 2;
      if (mode === 'booklet') {
        const n = Math.ceil(order.length / 4) * 4; const seq = [];
        for (let i = 0; i < n / 4; i++) seq.push(n - 1 - 2 * i, 2 * i, 2 * i + 1, n - 2 - 2 * i);
        order = seq.map(i => (i < srcPages.length ? i : -1));
      }
      if (per === 2) [W, H] = [H, W];
      const cells = per === 2 ? [[0, 0], [1, 0]] : [[0, 0], [1, 0], [0, 1], [1, 1]];
      const cols = 2, rows = per === 2 ? 1 : 2, m = 14;
      const cw = W / cols, ch = H / rows;
      for (let s = 0; s < order.length; s += per) {
        await progress(t('processingPage', { n: s / per + 1, total: Math.ceil(order.length / per) }));
        const sheet = out.addPage([W, H]);
        cells.forEach(([c, r], k) => {
          const idx = order[s + k]; const col = rtl ? cols - 1 - c : c;
          if (idx === undefined || idx < 0) return;
          drawEmbeddedFit(sheet, embs[idx], rots[idx], col * cw + cw / 2, H - (r * ch + ch / 2), cw - 2 * m, ch - 2 * m);
        });
        if (lines) {
          sheet.drawLine({ start: { x: W / 2, y: 0 }, end: { x: W / 2, y: H }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6), dashArray: [4, 4] });
          if (rows === 2) sheet.drawLine({ start: { x: 0, y: H / 2 }, end: { x: W, y: H / 2 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6), dashArray: [4, 4] });
        }
      }
      await showResult(v, [{ name: baseName(file.name) + (mode === 'booklet' ? '-booklet.pdf' : `-${per}up.pdf`), data: await out.save() }],
        mode === 'booklet' ? `<p class="hint">${esc(t('bookletPrint'))}</p>` : '');
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Add image or stamp */
function toolStamp() {
  const v = toolShell('stamp');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    let pic = null; // {canvas, aspect, url}
    const r = { x: 0.6, y: 0.75, w: 0.3, h: 0.1 };
    const ui = h(`<div style="margin-top:14px">
        <label class="btn primary">${esc(t('chooseStamp'))}<input type="file" accept="image/*" hidden name="pic"></label>
        <div data-rest class="hidden">
          <label class="check" style="margin-top:10px"><input type="checkbox" name="nowhite"> ${esc(t('removeWhite'))}</label>
          <div class="opts">
            <div class="field"><span>${esc(t('applyTo'))}</span>${seg('scope', [['all', t('allPages')], ['this', t('thisPage')]], 'all')}</div>
            <label class="field"><span>${esc(t('opacity'))} <output>100%</output></span><input type="range" name="op" min="10" max="100" value="100"></label>
          </div>
          <p class="hint">${esc(t('stampHint'))}</p>
          ${pagerHtml()}
          <div class="btn-row" style="justify-content:center"><button class="btn primary" data-save>${esc(t('save'))}</button></div>
        </div></div>`);
    body.appendChild(ui);
    let raw = null;
    const el = h(`<div class="placed stamp"><img alt=""><span class="hd" data-h="br"></span></div>`);
    const view = pageViewer(ui, js, () => fit());
    const pageAspect = () => view.w / view.h;
    function fit() { if (!pic) return; r.h = Math.min(1, r.w * pageAspect() / pic.aspect); r.x = Math.min(1 - r.w, r.x); r.y = Math.max(0, Math.min(1 - r.h, r.y)); placeRect(el, r); el.style.opacity = val(ui, 'op') / 100; }
    rectDrag(el, view.stage, r, () => { r.w = Math.min(r.w, 1 - r.x); fit(); });
    function makePic() {
      const c = document.createElement('canvas'); c.width = raw.width; c.height = raw.height; const ctx = c.getContext('2d'); ctx.drawImage(raw, 0, 0);
      if (ui.querySelector('[name=nowhite]').checked) {
        const d = ctx.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < d.data.length; i += 4) { const mn = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]); if (mn > 225) d.data[i + 3] = 0; else if (mn > 180) d.data[i + 3] = Math.round(255 * (225 - mn) / 45); }
        ctx.putImageData(d, 0, 0);
      }
      pic = { canvas: c, aspect: c.width / c.height, url: c.toDataURL('image/png') };
      el.querySelector('img').src = pic.url;
    }
    ui.querySelector('[name=pic]').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      await run(v, async () => { raw = await imageToCanvas(f, 1600); makePic(); });
      if (!pic) return;
      ui.querySelector('[data-rest]').classList.remove('hidden');
      if (!el.isConnected) { view.stage.appendChild(el); await view.show(1); }
      fit();
    });
    ui.querySelector('[name=nowhite]').addEventListener('change', () => { if (raw) { makePic(); fit(); } });
    ui.querySelector('[name=op]').addEventListener('input', e => { e.target.parentElement.querySelector('output').textContent = e.target.value + '%'; fit(); });
    ui.querySelector('[data-save]').addEventListener('click', () => run(v, async () => {
      const doc = await loadLib(bytes); const img = await embedCanvasPng(doc, pic.canvas);
      const pages = doc.getPages(); const targets = val(ui, 'scope') === 'all' ? pages : [pages[view.current - 1]];
      const op = val(ui, 'op') / 100;
      for (const p of targets) {
        const box = visualBox(p); const w = r.w * box.vw, hh = w / pic.aspect;
        drawImageVisual(p, box, img, r.x * box.vw + w / 2, box.vh - r.y * box.vh - hh / 2, w, hh, 0, op);
      }
      await showResult(v, [{ name: baseName(file.name) + '-stamped.pdf', data: await doc.save() }]);
    }));
  });
  return v;
}

/* Insert pages */
function toolInsert() {
  const v = toolShell('insert');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const doc0 = await loadLib(bytes); const n = doc0.getPageCount();
    let other = null;
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n }))}</p>
        <div class="field" style="margin-top:12px"><span>${esc(t('insertWhat'))}</span>${seg('what', [['blank', t('insBlank')], ['pdf', t('insPdf')]], 'blank')}</div>
        <div class="opts">
          <label class="field" data-for="blank"><span>${esc(t('howMany'))}</span><input type="number" name="count" value="1" min="1" max="100"></label>
          <div class="field hidden" data-for="pdf"><span>${esc(t('otherPdf'))}</span><label class="btn">${esc(t('chooseFile'))}<input type="file" accept="application/pdf,.pdf" hidden name="other"></label><small class="hint" data-oname></small></div>
          <label class="field"><span>${esc(t('where'))}</span><select name="pos">
            <option value="0">${esc(t('atStart'))}</option>
            ${Array.from({ length: n }, (_, i) => `<option value="${i + 1}" ${i === n - 1 ? 'selected' : ''}>${esc(i === n - 1 ? t('atEnd') : t('afterPage', { n: i + 1 }))}</option>`).join('')}
          </select></label>
        </div>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('insertBtn'))}</button></div></div>`);
    const sync = () => opts.querySelectorAll('[data-for]').forEach(x => x.classList.toggle('hidden', x.dataset.for !== val(opts, 'what')));
    opts.addEventListener('change', e => { if (e.target.name === 'what') sync(); }); sync();
    opts.querySelector('[name=other]').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      await run(v, async () => { const ob = await readBytes(f); const od = await loadLib(ob); other = od; opts.querySelector('[data-oname]').textContent = `${f.name} · ${t('pages', { n: od.getPageCount() })}`; });
    });
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const doc = await loadLib(bytes); const pos = +opts.querySelector('[name=pos]').value;
      if (val(opts, 'what') === 'blank') {
        const ref = doc.getPage(Math.max(0, Math.min(n - 1, pos - 1))); const { width, height } = ref.getSize();
        const count = Math.max(1, Math.min(100, +val(opts, 'count') || 1));
        for (let i = 0; i < count; i++) doc.insertPage(pos + i, [width, height]);
      } else {
        if (!other) throw new Error(t('pickOtherPdf'));
        const copied = await doc.copyPages(other, other.getPageIndices());
        copied.forEach((p, i) => doc.insertPage(pos + i, p));
      }
      await showResult(v, [{ name: baseName(file.name) + '-inserted.pdf', data: await doc.save() }]);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Extract images */
function toolExtract() {
  const v = toolShell('extract');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const name = baseName(file.name); v.zipName = name + '-images.zip';
    const row = h(`<div class="btn-row"><button class="btn primary" data-go>${esc(t('extractBtn'))}</button></div>`);
    row.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const L = window.PDFLib; const { PDFName, PDFRawStream, PDFArray, PDFNumber } = L; const N = k => PDFName.of(k);
      const num = o => (o instanceof PDFNumber ? o.asNumber() : 0);
      const doc = await loadLib(bytes); const outs = []; let k = 0;
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFRawStream)) continue; const d = obj.dict;
        if (String(d.get(N('Subtype'))) !== '/Image' || d.get(N('ImageMask'))) continue;
        const w = num(d.lookup(N('Width'))), hgt = num(d.lookup(N('Height')));
        if (w < 32 || hgt < 32) continue;
        let f = d.lookup(N('Filter')); if (f instanceof PDFArray) f = f.size() === 1 ? f.lookup(0) : null; const filter = f ? String(f) : '';
        k++; if (k % 5 === 0) await progress(t('foundN', { n: outs.length }));
        if (filter === '/DCTDecode') { outs.push({ name: `${name}-image-${outs.length + 1}.jpg`, data: obj.contents.slice(), type: 'image/jpeg' }); continue; }
        if (filter !== '/FlateDecode' || num(d.lookup(N('BitsPerComponent'))) !== 8) continue;
        const dp = d.lookup(N('DecodeParms')); if (dp && num(dp.lookup?.(N('Predictor'))) > 1) continue;
        let cs = d.lookup(N('ColorSpace')), comps = 0;
        if (cs instanceof PDFName) comps = { '/DeviceRGB': 3, '/DeviceGray': 1 }[String(cs)] || 0;
        else if (cs instanceof PDFArray && String(cs.lookup(0)) === '/ICCBased') { const s = cs.lookup(1); comps = s && s.dict ? num(s.dict.lookup(N('N'))) : 0; }
        if (comps !== 1 && comps !== 3) continue;
        try {
          const raw = await inflate(obj.contents); if (raw.length < w * hgt * comps) continue;
          const id = new ImageData(w, hgt);
          for (let i = 0, j = 0; i < w * hgt; i++, j += comps) { const o = i * 4; if (comps === 3) { id.data[o] = raw[j]; id.data[o + 1] = raw[j + 1]; id.data[o + 2] = raw[j + 2]; } else id.data[o] = id.data[o + 1] = id.data[o + 2] = raw[j]; id.data[o + 3] = 255; }
          const c = document.createElement('canvas'); c.width = w; c.height = hgt; c.getContext('2d').putImageData(id, 0, 0);
          outs.push({ name: `${name}-image-${outs.length + 1}.png`, data: await canvasBlob(c, 'image/png'), type: 'image/png' });
          c.width = c.height = 0;
        } catch {}
      }
      if (!outs.length) throw new Error(t('noImages'));
      await showResult(v, outs, `<p class="hint">${esc(t('foundN', { n: outs.length }))}</p>`);
    }));
    body.appendChild(row);
  });
  return v;
}

/* Black & white */
function toolGray() {
  const v = toolShell('gray');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const js = await loadJs(bytes);
    const opts = h(`<div>
        <p class="hint">${esc(t('pages', { n: js.numPages }))}</p>
        <div class="field" style="margin-top:12px"><span>${esc(t('quality'))}</span>${seg('q', [['150', t('qNormal')], ['200', t('qHigh2')]], '150')}</div>
        <p class="warn">${esc(t('grayNote'))}</p>
        <div class="btn-row"><button class="btn primary" data-go>${esc(t('grayBtn'))}</button></div></div>`);
    opts.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      const dpi = +val(opts, 'q'); const out = await PDFDocument.create();
      for (let i = 1; i <= js.numPages; i++) {
        await progress(t('processingPage', { n: i, total: js.numPages }));
        const { canvas, width, height } = await renderPage(js, i, { scale: dpi / 72, maxSide: 3000 });
        const ctx = canvas.getContext('2d'); const d = ctx.getImageData(0, 0, canvas.width, canvas.height); const p = d.data;
        for (let k = 0; k < p.length; k += 4) p[k] = p[k + 1] = p[k + 2] = p[k] * 0.3 + p[k + 1] * 0.59 + p[k + 2] * 0.11;
        ctx.putImageData(d, 0, 0);
        const img = await out.embedJpg(new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.8)).arrayBuffer()));
        canvas.width = canvas.height = 0;
        out.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
      }
      await showResult(v, [{ name: baseName(file.name) + '-bw.pdf', data: await out.save() }]);
    }));
    body.appendChild(opts);
  });
  return v;
}

/* Repair */
function toolRepair() {
  const v = toolShell('repair');
  const body = v.querySelector('.body');
  singlePdf(body, async (file, bytes) => {
    const row = h(`<div><p class="hint">${esc(t('repairHint'))}</p><div class="btn-row"><button class="btn primary" data-go>${esc(t('repairBtn'))}</button></div></div>`);
    row.querySelector('[data-go]').addEventListener('click', () => run(v, async () => {
      await progress(t('working'));
      const r = await runQpdf(bytes, ['--object-streams=generate', '@in', '@out']);
      let data = null, how = 'repairOk';
      if (r.out) { try { await PDFDocument.load(r.out); data = r.out; } catch (e) { if (/encrypt/i.test(String(e && e.message))) throw new Error(t('encrypted')); } }
      if (!data) {
        // Second try: pdf-lib reads objects one by one without trusting the cross-reference table, then writes a clean file.
        try {
          const d = await PDFDocument.load(bytes, { throwOnInvalidObject: false, updateMetadata: false });
          if (d.getPageCount() > 0) { const out = await d.save(); const chk = await pdfjsLib.getDocument({ data: out.slice(), isEvalSupported: false }).promise; await (await chk.getPage(1)).getOperatorList(); chk.destroy(); data = out; }
        } catch (e) { if (/encrypt/i.test(String(e && e.message))) throw new Error(t('encrypted')); }
      }
      if (!data) {
        // Last resort: if the pages can still be drawn, rebuild the file from page images.
        let js;
        try { js = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; }
        catch (e) { if (e && e.name === 'PasswordException') throw new Error(t('encrypted')); throw new Error(t('repairFail')); }
        const out = await PDFDocument.create();
        for (let i = 1; i <= js.numPages; i++) {
          await progress(t('processingPage', { n: i, total: js.numPages }));
          try {
            const { canvas, width, height } = await renderPage(js, i, { scale: 2, maxSide: 3000 });
            const img = await out.embedJpg(new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.85)).arrayBuffer()));
            out.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
          } catch {}
        }
        if (!out.getPageCount()) throw new Error(t('repairFail'));
        data = await out.save(); how = 'repairImages';
      }
      await showResult(v, [{ name: baseName(file.name) + '-repaired.pdf', data }], `<p class="hint">${esc(t(how))}</p>`);
    }));
    body.appendChild(row);
  });
  return v;
}


/* ---------------- My files: finished files kept on this device (IndexedDB) ---------------- */
const FILES_CAP = 400 * 1048576; // keep at most ~400 MB; the oldest files are removed first
function saveEnabled() { try { return localStorage.getItem('saveFiles') !== 'off'; } catch { return true; } }
let dbP = null;
function openDb() {
  return dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open('pdf-tools', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id', autoIncrement: true }); r.result.createObjectStore('data'); };
    r.onsuccess = () => res(r.result); r.onerror = () => { dbP = null; rej(r.error); };
  });
}
const idb = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(mode, fn) {
  const db = await openDb(); const t_ = db.transaction(['meta', 'data'], mode);
  const out = await fn(t_.objectStore('meta'), t_.objectStore('data'));
  await new Promise((res, rej) => { t_.oncomplete = res; t_.onerror = t_.onabort = () => rej(t_.error); });
  return out;
}
async function listLocal() { return (await tx('readonly', m => idb(m.getAll()))).sort((a, b) => b.time - a.time); }
async function getLocal(meta) { const buf = await tx('readonly', (m, d) => idb(d.get(meta.id))); return new File([buf], meta.name, { type: meta.type }); }
async function delLocal(ids) { await tx('readwrite', (m, d) => Promise.all(ids.flatMap(id => [idb(m.delete(id)), idb(d.delete(id))]))); }
let persistAsked = false;
async function saveLocal(file, tool) {
  try {
    if (file.size > FILES_CAP) return false;
    const buf = await file.arrayBuffer(); // stored as bytes: works on every browser, including older iPhones
    await tx('readwrite', async (m, d) => { const id = await idb(m.add({ name: file.name, type: file.type, size: file.size, tool, time: Date.now() })); await idb(d.put(buf, id)); });
    const all = await listLocal(); let total = 0; const drop = [];
    for (const f of all) { total += f.size; if (total > FILES_CAP) drop.push(f.id); }
    if (drop.length) await delLocal(drop);
    if (!persistAsked && navigator.storage?.persist) { persistAsked = true; navigator.storage.persist().catch(() => {}); }
    return true;
  } catch (e) { console.warn('save failed', e); return false; }
}
function filesView() {
  const v = h(`<section>
      <div class="tool-head"><a class="back" href="#">${lang === 'ar' ? '→' : '←'} ${esc(t('back'))}</a><h2>${esc(t('myFiles'))}</h2></div>
      <p class="tool-desc">${esc(t('filesSub'))}</p>
      <div class="files-bar">
        <label class="check"><input type="checkbox" name="save" ${saveEnabled() ? 'checked' : ''}> ${esc(t('filesSave'))}</label>
        <span class="grow"></span>
        <label class="btn small">${esc(t('filesAdd'))}<input type="file" multiple hidden name="add"></label>
        <button class="btn small" data-clear>${esc(t('filesClear'))}</button>
      </div>
      <p class="hint" data-used></p>
      <ul class="saved-list"></ul>
      <div class="error err-slot"></div></section>`);
  const ul = v.querySelector('.saved-list');
  const urls = [];
  async function draw() {
    urls.splice(0).forEach(u => URL.revokeObjectURL(u));
    let items = [];
    try { items = await listLocal(); } catch (e) { v.querySelector('.err-slot').textContent = friendlyError(e); }
    const total = items.reduce((a, f) => a + f.size, 0);
    v.querySelector('[data-used]').textContent = items.length ? t('filesUsed', { n: items.length, size: '\u2068' + fmtSize(total) + '\u2069' }) : t('filesEmpty');
    v.querySelector('[data-clear]').classList.toggle('hidden', !items.length);
    ul.innerHTML = '';
    const df = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { dateStyle: 'medium', timeStyle: 'short' });
    for (const m of items) {
      const toolName = TOOLS.some(x => x.id === m.tool) ? t('t_' + m.tool) : '';
      const li = h(`<li><div class="info"><a href="#files" data-dl>${esc(m.name)}</a><span class="meta"><bdi>${fmtSize(m.size)}</bdi> · <bdi>${esc(df.format(m.time))}</bdi>${toolName ? ' · <bdi>' + esc(toolName) + '</bdi>' : ''}</span></div>
          <div class="btns"><button class="btn small primary" data-use>${esc(t('filesOpen'))}</button><button class="btn small" data-dl>${esc(t('download'))}</button><button class="btn small" data-del>${esc(t('filesDelete'))}</button></div></li>`);
      li.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', async e => {
        e.preventDefault();
        const f = await getLocal(m); const u = URL.createObjectURL(f); urls.push(u);
        const a = document.createElement('a'); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      }));
      li.querySelector('[data-use]').addEventListener('click', async () => {
        incomingFiles = [await getLocal(m)]; incomingFrom = 'files';
        if (location.hash === '#shared') route(true); else location.hash = 'shared';
      });
      li.querySelector('[data-del]').addEventListener('click', async () => { await delLocal([m.id]); draw(); });
      ul.appendChild(li);
    }
  }
  v.querySelector('[name=save]').addEventListener('change', e => { try { localStorage.setItem('saveFiles', e.target.checked ? 'on' : 'off'); } catch {} });
  v.querySelector('[name=add]').addEventListener('change', async e => { for (const f of e.target.files) await saveLocal(f, ''); e.target.value = ''; draw(); });
  v.querySelector('[data-clear]').addEventListener('click', async () => {
    if (!confirm(t('filesClearAsk'))) return;
    await delLocal((await listLocal()).map(f => f.id)); draw();
  });
  draw();
  return v;
}

/* ---------------- offline readiness + install ---------------- */
const offline = { state: 'unknown', p: 0 };
let installEvt = null;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function renderOffline(el) {
  el = el || document.querySelector('[data-off]');
  if (!el) return;
  let msg = '', bar = '', cls = 'off-card';
  if (!navigator.onLine && offline.state !== 'loading') { msg = t('offNow'); cls += ' ok'; }
  else if (offline.state === 'ready') { msg = '✓ ' + t('offReady'); cls += ' ok'; }
  else if (offline.state === 'loading') { msg = t('offLoading', { p: offline.p }); bar = `<div class="bar"><i style="width:${offline.p}%"></i></div>`; }
  else if (offline.state === 'failed') msg = t('offFail');
  else if (offline.state === 'none') msg = t('offWait');
  const canInstall = installEvt && !isStandalone();
  const iosHint = isIos && !isStandalone() && offline.state === 'ready';
  if (!msg && !canInstall) { el.innerHTML = ''; return; }
  el.innerHTML = '';
  const card = h(`<div class="${cls}"><div class="msg">${esc(msg)}${bar}${iosHint ? `<span class="hint" style="display:block">${esc(t('iosInstall'))}</span>` : ''}</div>
      ${canInstall ? `<button class="btn small primary" data-install>${esc(t('installApp'))}</button>` : ''}</div>`);
  card.querySelector('[data-install]')?.addEventListener('click', async () => { const ev = installEvt; installEvt = null; ev.prompt(); await ev.userChoice.catch(() => {}); renderOffline(); });
  el.appendChild(card);
}
function updateNet() { document.getElementById('netBadge').classList.toggle('hidden', navigator.onLine); renderOffline(); }
window.addEventListener('online', () => { updateNet(); if (offline.state === 'failed') askFill(); });
window.addEventListener('offline', updateNet);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderOffline(); });
window.addEventListener('appinstalled', () => { installEvt = null; renderOffline(); });
async function askFill() {
  try { const reg = await navigator.serviceWorker.ready; reg.active?.postMessage('offline-fill'); } catch {}
}

/* ---------------- router ---------------- */
let lastHash = null;
function route(force) {
  const id = location.hash.slice(1);
  if (!force && id === lastHash && $app.firstChild) return;
  lastHash = id;
  const tool = TOOLS.find(x => x.id === id);
  $app.innerHTML = '';
  const view = tool ? tool.render(tool.id) : id === 'shared' ? sharedView() : id === 'files' ? filesView() : home();
  $app.appendChild(view);
  if (tool) { addRecent(tool.id); feedIncoming(view); }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => route());
applyLang();
route();

updateNet();
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.addEventListener('message', e => {
    const d = e.data || {};
    if (d.type !== 'offline') return;
    offline.state = d.done ? 'ready' : d.failed ? 'failed' : 'loading';
    offline.p = Math.round(100 * d.have / d.total);
    renderOffline();
  });
  offline.state = 'loading';
  navigator.serviceWorker.register('sw.js').then(askFill).catch(() => { offline.state = 'none'; renderOffline(); });
} else offline.state = 'none';
