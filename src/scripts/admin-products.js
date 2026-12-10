// The Products page of /admin (owner only): publish the catalog on the shop.
// The posters themselves are managed in the sheet's Products tab. The button
// asks Apps Script (Code.gs: publishCatalog), which asks GitHub to rebuild the
// site; the server checks the owner, and GitHub's token never comes here.

const RUNS_URL = 'https://github.com/leoelh/postry/actions/workflows/deploy.yml';
let busy = false;
let note = null; // { ok, text }

/** @param {{ state, esc }} ctx */
export function renderProducts(box, { state, esc }) {
  box.innerHTML = `
    <div class="head"><div><h1 class="head__title">Products</h1><p class="head__sub">Posters and prices are managed in the sheet</p></div></div>
    <div class="sec sec--card">
      <h2 class="sec__t">Publish catalog</h2>
      <p>The shop updates itself every 30 minutes. After a change in the sheet (a poster switched on or off, a new price), publish to update it now. It takes about 3 minutes, longer with many new posters.</p>
      <p><button class="btn btn--gold" type="button" data-publish ${busy ? 'disabled' : ''}>${busy ? 'Sending…' : 'Publish catalog'}</button>
      ${state.sheetUrl ? `<a class="btn btn--ghost" href="${esc(state.sheetUrl)}" target="_blank" rel="noopener noreferrer">Open the sheet</a>` : ''}</p>
      <p class="sub" role="status">${note ? esc(note.text) : ''}${note?.ok ? ` <a href="${RUNS_URL}" target="_blank" rel="noopener noreferrer">Follow it on GitHub</a>` : ''}</p>
    </div>`;
}

/** @param {() => { call, problem, rerender }} ctx */
export function bindProducts(box, ctx) {
  box.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-publish]') || busy) return;
    const { call, problem, rerender } = ctx();
    busy = true;
    note = null;
    rerender();
    try {
      await call('publishCatalog', {}, { write: true });
      note = { ok: true, text: 'Requested. The shop will be up to date in about 3 minutes.' };
    } catch (err) {
      note = { ok: false, text: problem(err) };
    }
    busy = false;
    rerender();
  });
}
