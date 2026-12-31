// Photo gifts in an order ("Design your gift", src/lib/gift.js): the customer's
// message, the preview, "Download print file" (rendered here, in the browser, at
// 300 dpi, and saved in the order's folder) and "Open in editor". Owner and
// staff; every file comes through op fileChunk, for signed-in team members only.
// The editor and the print code load on the first use.
import { chunkRanges, toBase64, UPLOAD_MAX } from '../lib/owner.js';
import { newProject, photoFile, readProject, toFile } from '../lib/gift.js';
import LIST from '../data/templates.json';

export const isGift = (l) => l?.type === 'template';

let ctx = null;            // { call, fetchChunks, saveBlob, toast, problem, esc, svg, find, applyOrder, redraw }
const lists = new Map();   // `${order}|${index}` -> { files } | { loading } | { error }
const previews = new Map();// Drive file id -> object URL
let blobs = new Map();     // Drive file id -> Blob, for the last gift opened
let blobsOf = '';
const working = new Map(); // `${order}|${index}` -> what it is doing now ("Placing photo 3 of 9…")
let dlg = null;
let open = null;           // the gift in the editor: { key, order, index, ed, fresh, names, dirty, busy }

export const initGifts = (c) => { ctx = c; };
export function forgetGifts() {
  closeEditor(true);
  lists.clear(); working.clear(); blobs.clear(); blobsOf = '';
  previews.forEach((u) => URL.revokeObjectURL(u)); previews.clear();
}
const keyOf = (o, i) => `${o.id}|${i}|${o.lines[i]?.pos ?? ''}|${o.lines[i]?.from ?? ''}`;

// ---------------------------------------------------------------- files

async function listFiles(o, i, { fresh = false } = {}) {
  const key = keyOf(o, i);
  if (!fresh && lists.get(key)?.files) return lists.get(key).files;
  const { files } = await ctx.call('itemFiles', { id: o.id, index: i });
  lists.set(key, { files: (files || []).filter((f) => f.kind) });
  return lists.get(key).files;
}

/** The files and preview of the order's gifts, once each, when its panel opens. */
export function loadGifts(o) {
  (o.lines || []).forEach((l, i) => {
    if (!isGift(l)) return;
    const key = keyOf(o, i);
    if (lists.has(key) && !lists.get(key).error) return;
    lists.set(key, { loading: true });
    listFiles(o, i, { fresh: true })
      .then(async (files) => {
        ctx.redraw(o);
        const p = files.find((f) => f.kind === 'preview');
        if (!p || previews.has(p.id)) return;
        previews.set(p.id, URL.createObjectURL((await ctx.fetchChunks('fileChunk', { id: o.id, index: i, fileId: p.id })).blob));
      })
      .catch(() => { if (!lists.get(key)?.files) lists.set(key, { error: true }); })
      .finally(() => ctx.redraw(o));
  });
}

async function blobOf(o, i, file) {
  const key = keyOf(o, i);
  if (blobsOf !== key) { blobs = new Map(); blobsOf = key; } // one gift's photos in memory at a time
  if (!blobs.has(file.id)) blobs.set(file.id, (await ctx.fetchChunks('fileChunk', { id: o.id, index: i, fileId: file.id })).blob);
  return blobs.get(file.id);
}

/** One file into the order's folder: in 3 MB pieces, then put together there. Returns the order. */
async function saveFile(o, i, kind, name, blob, say) {
  const ranges = chunkRanges(blob.size);
  const uploadId = (crypto.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 32);
  for (const [n, [a, b]] of ranges.entries()) {
    const data = toBase64(new Uint8Array(await blob.slice(a, b).arrayBuffer()));
    for (let tries = 0; ; tries++) {
      try {
        await ctx.call('productUpload', { uploadId, index: n, count: ranges.length, data }, { write: true, timeout: 120000 });
        break;
      } catch (err) {
        if (tries >= 2 || !['network', 'timeout'].includes(err.code)) throw err;
      }
    }
    say?.((n + 1) / ranges.length);
  }
  const r = await ctx.call('giftFile', { id: o.id, index: i, kind, name, uploadId, count: ranges.length }, { write: true, timeout: 120000 });
  ctx.applyOrder(r.order);
  return r.order;
}

/** The gift's project, view and photo reader. */
async function openGift(o, i, say) {
  const line = o.lines[i];
  const t = LIST.find((x) => x.id === line.id);
  if (!t) throw Object.assign(new Error('template'), { say: `The design “${line.id}” is not on the site any more.` });
  say('Reading the project…');
  const files = await listFiles(o, i, { fresh: true });
  const pf = files.find((f) => f.kind === 'project');
  if (!pf) throw Object.assign(new Error('project'), { say: 'The project file is not in the order’s folder: the customer’s upload did not finish. Ask them for the photos, then use “Open in editor”.' });
  const { loadView } = await import('../lib/gift-draw.js');
  const raw = JSON.parse(await (await ctx.fetchChunks('fileChunk', { id: o.id, index: i, fileId: pf.id })).blob.text());
  const view = await loadView(t);
  const project = readProject(raw, view);
  if (!project) throw Object.assign(new Error('project'), { say: 'The project file could not be read.' });
  project.size = line.size === 'A3' ? 'a3' : 'a4'; // the order's size is the one that was paid
  const byName = new Map(files.map((f) => [f.name, f]));
  return { view, project, byName, line };
}
const said = (err) => err.say || ctx.problem(err);

// ---------------------------------------------------------------- the print file

/** Renders, downloads (PNG and PDF) and saves both in the order's folder. */
async function print(o, i, source, say) {
  const { renderPrint, printFiles } = await import('../lib/gift-print.js');
  const { view, project, photoBlob } = source;
  const canvas = await renderPrint({ view, project, photoBlob, say });
  say('Making the PNG and the PDF…');
  const { png, pdf } = await printFiles(canvas, { size: project.size, title: `${o.id} ${o.lines[i].name}` });
  canvas.width = canvas.height = 1; // an A3 is 70 MB of memory
  const size = project.size.toUpperCase();
  const base = `${o.id}_${String(o.lines[i].pos).padStart(2, '0')}_${view.id}_${size}`;
  ctx.saveBlob(png, `${base}.png`);
  await new Promise((r) => setTimeout(r, 600)); // two downloads at once: browsers may drop the second
  ctx.saveBlob(pdf, `${base}.pdf`);
  // The PDF first: the PNG marks the line as ready for the print queue.
  await saveFile(o, i, 'print', `print-${size}.pdf`, pdf, (p) => say(`Saving the PDF in the order’s folder… ${Math.round(p * 100)}%`));
  if (png.size <= UPLOAD_MAX) await saveFile(o, i, 'print', `print-${size}.png`, png, (p) => say(`Saving the PNG in the order’s folder… ${Math.round(p * 100)}%`));
  lists.delete(keyOf(o, i));
}

export async function printGift(o, i) {
  const key = keyOf(o, i);
  if (working.size) return ctx.toast('A print file is already being made.');
  const say = (t) => { working.set(key, t); ctx.redraw(o); };
  try {
    const g = await openGift(o, i, say);
    const photoBlob = async (n, p) => {
      const f = g.byName.get(p.id);
      if (!f) throw Object.assign(new Error('photo'), { say: `${n ? `Photo ${n}` : 'The background photo'} is not in the order’s folder. Use “Open in editor” to add it.` });
      return blobOf(o, i, f);
    };
    await print(o, i, { ...g, photoBlob }, say);
    ctx.toast(`Print file ready: ${o.id}, ${o.lines[i].name}`);
  } catch (err) {
    if (err.code !== 'forbidden') ctx.toast(`Print file not made. ${said(err)}`, { danger: true, ms: 9000 });
  } finally {
    working.delete(key);
    loadGifts(ctx.find(o.id) || o);
    ctx.redraw(o);
  }
}

// ---------------------------------------------------------------- in the order panel and the print queue

export function giftHtml(o, l, i) {
  const { esc, svg } = ctx;
  const got = lists.get(keyOf(o, i));
  const now = working.get(keyOf(o, i));
  const files = got?.files || [];
  const pic = previews.get(files.find((f) => f.kind === 'preview')?.id);
  const lost = got?.files && (!files.some((f) => f.kind === 'project') || files.filter((f) => f.kind === 'photo').length < (l.photos || 0));
  const prints = files.filter((f) => f.kind === 'print');
  return `<div class="gift">
    ${pic ? `<img class="gift__pic" src="${pic}" alt="Preview of the customer’s design" />` : ''}
    <div class="gift__main">
      ${l.message ? `<div class="gift__msg"><span class="gift__k">Message, check the spelling</span><p dir="auto">${esc(l.message)}</p></div>` : ''}
      ${l.year ? `<p class="sub">Year: <b class="num">${esc(l.year)}</b></p>` : ''}
      ${lost ? `<p class="gift__bad">${svg('alert', 15)}<span>Some of the customer’s files are missing: the upload may not have finished.</span></p>` : ''}
      ${got?.error ? '<p class="gift__bad">Could not list the files.</p>' : ''}
      <div class="gift__acts">
        <button class="btn btn--gold btn--sm" type="button" data-gift-print="${i}"${now ? ' disabled' : ''}>${svg('download', 15)}Download print file</button>
        <button class="btn btn--ghost btn--sm" type="button" data-gift-edit="${i}"${now ? ' disabled' : ''}>${svg('image', 15)}Open in editor</button>
        ${o.files ? `<a class="btn btn--ghost btn--sm" href="${esc(o.files)}" target="_blank" rel="noopener noreferrer">${svg('external', 15)}Folder</a>` : ''}
      </div>
      <p class="sub" role="status">${now ? esc(now) : l.print || prints.length ? 'Print file saved in the order’s folder. ✓' : got?.loading ? 'Finding the files…' : 'No print file yet.'}</p>
    </div>
  </div>`;
}

/** What the print queue shows on a gift: ready, or a button to make its file. */
export function giftQueueHtml(o, l, i) {
  const now = working.get(keyOf(o, i));
  if (now) return `<span class="sub pq__gift" role="status">${ctx.esc(now)}</span>`;
  return l.print ? '<span class="sub pq__gift">Print file ready ✓</span>'
    : `<button class="btn btn--ghost btn--sm pq__gift" type="button" data-gift-render="${ctx.esc(o.id)}" data-i="${i}">${ctx.svg('print', 15)}Render print file</button>`;
}

export function onGiftClick(e, o) {
  const p = e.target.closest('[data-gift-print]');
  if (p) { printGift(o, Number(p.dataset.giftPrint)); return true; }
  const d = e.target.closest('[data-gift-edit]');
  if (d) { editGift(o, Number(d.dataset.giftEdit)); return true; }
  return false;
}

// ---------------------------------------------------------------- the editor

function dialog() {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'gdlg';
  dlg.setAttribute('aria-labelledby', 'gdlg-t');
  document.body.appendChild(dlg);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeEditor(); });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-g-close]')) closeEditor();
    else if (e.target.closest('[data-g-save]')) save();
    else if (e.target.closest('[data-g-print]')) saveAndPrint();
  });
  return dlg;
}

function bar(text = '') {
  if (!open) return;
  dlg.querySelector('[data-g-say]').textContent = text || (open.dirty ? 'Changes not saved' : '');
  const off = !!open.busy || !open.ed;
  dlg.querySelector('[data-g-save]').disabled = off || !open.dirty;
  dlg.querySelector('[data-g-print]').disabled = off;
  dlg.querySelector('[data-g-close]').disabled = !!open.busy;
}

function closeEditor(force = false) {
  if (!open) return;
  if (!force && open.busy) return;
  if (!force && open.dirty && !confirm('Close without saving your changes?')) return;
  open.ed?.destroy();
  open = null;
  dlg.close();
  dlg.innerHTML = '';
}

async function editGift(o, i) {
  if (open || working.size) return;
  const { esc, svg } = ctx;
  const d = dialog();
  const mine = open = { order: o.id, index: i, ed: null, fresh: new Map(), names: new Map(), dirty: false, busy: '', byName: new Map() };
  d.innerHTML = `
    <div class="gdlg__head"><div><h2 class="amxb__title" id="gdlg-t">${esc(o.lines[i].name)} · ${esc(o.lines[i].size)}</h2><p class="sub num">${esc(o.id)}</p></div>
      <button class="iconbtn iconbtn--ghost" type="button" data-g-close aria-label="Close">${svg('close')}</button></div>
    <div class="gdlg__ed" data-g-ed><p class="state__text gdlg__wait" data-g-wait role="status"></p></div>
    <div class="gdlg__foot"><span class="sub" data-g-say role="status"></span>
      <button class="btn btn--ghost" type="button" data-g-save disabled>Save changes</button>
      <button class="btn btn--gold" type="button" data-g-print disabled>${svg('download', 16)}Download print file</button></div>`;
  d.showModal();
  bar();
  const say = (t) => { const w = d.querySelector('[data-g-wait]'); if (w && open === mine) w.textContent = t; };
  try {
    let g;
    try { g = await openGift(o, i, say); } catch (err) {
      if (err.message !== 'project') throw err;
      // No project in the folder: an empty one, to fill with photos the customer sends again.
      const { loadView } = await import('../lib/gift-draw.js');
      const view = await loadView(LIST.find((x) => x.id === o.lines[i].id));
      g = { view, project: newProject(view, o.lines[i].size === 'A3' ? 'a3' : 'a4'), byName: new Map() };
      if (g.project.message) g.project.message.text = o.lines[i].message || '';
      if (g.project.texts.year !== undefined && o.lines[i].year) g.project.texts.year = o.lines[i].year;
    }
    if (open !== mine) return;
    const [{ mountEditor }, { default: strings }] = await Promise.all([import('./gift-editor.js'), import('../i18n/en.json')]);
    if (open !== mine) return;
    mine.byName = g.byName;
    const box = d.querySelector('[data-g-ed]');
    box.innerHTML = '<div data-g-mount></div>';
    let left = [];
    mine.ed = await mountEditor(box.firstElementChild, {
      view: g.view, project: g.project, t: strings.gift.ed, lang: 'en', sizes: false, keepLost: true,
      onReset: () => {
        if (!confirm('Go back to the last saved version?')) return;
        mine.ed.setProject(readProject(JSON.parse(mine.saved), g.view));
        mine.dirty = false;
        bar();
      },
      files: {
        get: (id) => mine.fresh.get(id) ?? (mine.byName.has(id) ? blobOf(o, i, mine.byName.get(id)) : null),
        async put(file) {
          const id = `new:${Math.random().toString(36).slice(2, 10)}`;
          mine.fresh.set(id, file);
          return { id, name: file.name };
        },
      },
      onChange: () => { mine.dirty = true; if (open === mine) bar(); },
      onLost: (n) => { left = [...left, n]; setTimeout(() => mine.ed?.note(`Photo ${left.join(', ')} could not be loaded: replace it, or close and try again.`, { stay: true })); },
    });
    box.firstElementChild.classList.add('ge--wide');
    mine.ed.refresh();
    mine.ed.setSaved('Drag, zoom or change anything, then save.', false);
    mine.saved = JSON.stringify(g.project);
    bar();
  } catch (err) {
    if (open === mine) say(`Could not open it. ${said(err)}`);
  }
}

/** Saves the photos added here, then the project, then its preview. Returns true when saved. */
async function save() {
  const mine = open;
  if (!mine?.ed || mine.busy) return false;
  const o = ctx.find(mine.order);
  const { ed } = mine;
  if (!o) return false;
  if (ed.missing.length) { ed.focusMissing(); bar(`Photo ${ed.missing.join(', ')} is missing`); return false; }
  if (!ed.ready) { bar('Some photos are still loading, or could not be loaded'); return false; }
  const pos = o.lines[mine.index].pos;
  mine.busy = 'save';
  bar('Saving…');
  const root = dlg.querySelector('[data-g-mount]');
  root.inert = true;
  try {
    const project = JSON.parse(JSON.stringify(ed.project));
    for (const [slot, p] of Object.entries(project.photos)) {
      const file = mine.fresh.get(p.id);
      if (!file || mine.names.has(p.id)) continue;
      // Its own name: the customer's original stays in the folder.
      const full = photoFile(pos, Number(slot), { name: `${p.id.slice(4)}-${p.name}`, mime: file.type });
      await saveFile(o, mine.index, 'photo', full.slice(3), file, (k) => bar(`Saving photo ${slot}… ${Math.round(k * 100)}%`));
      mine.names.set(p.id, full);
    }
    const json = toFile(project, (n, p) => mine.names.get(p.id) ?? p.id);
    bar('Saving the project…');
    await saveFile(o, mine.index, 'project', 'project.json', new Blob([JSON.stringify(json)], { type: 'application/json' }));
    const { toBlob } = await import('../lib/gift-draw.js');
    await saveFile(o, mine.index, 'preview', 'preview.png', await toBlob(await ed.snapshot(1200), 'image/png'));
    mine.saved = JSON.stringify(project);
    mine.dirty = JSON.stringify(ed.project) !== mine.saved;
    lists.delete(keyOf(o, mine.index));
    loadGifts(ctx.find(o.id));
    ctx.toast('Saved in the order’s folder.');
    return true;
  } catch (err) {
    ctx.toast(`Not saved. ${said(err)}`, { danger: true, ms: 9000 });
    return false;
  } finally {
    mine.busy = '';
    root.inert = false;
    if (open === mine) bar();
  }
}

async function saveAndPrint() {
  const mine = open;
  if (!mine?.ed || mine.busy) return;
  if (mine.dirty && !(await save())) return;
  if (!mine.ed.ready) { bar('Some photos are still loading, or could not be loaded'); return; }
  const o = ctx.find(mine.order);
  mine.busy = 'print';
  const root = dlg.querySelector('[data-g-mount]');
  root.inert = true;
  try {
    const photoBlob = async (n, p) => mine.fresh.get(p.id) ?? blobOf(o, mine.index, mine.byName.get(p.id));
    await print(o, mine.index, { view: mine.ed.view, project: mine.ed.project, photoBlob }, bar);
    ctx.toast('Print file downloaded and saved in the order’s folder.');
    loadGifts(ctx.find(o.id));
  } catch (err) {
    ctx.toast(`Print file not made. ${said(err)}`, { danger: true, ms: 9000 });
  } finally {
    mine.busy = '';
    root.inert = false;
    if (open === mine) bar();
  }
}
