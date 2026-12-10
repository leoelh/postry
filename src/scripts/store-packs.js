// Packs in the store itself (the Packs page and the home page). The ad landing
// pages have their own script, lp.js; both use lp-packs.js and lp-picker.js.
import { checkPacks, photosToBuilder } from './lp-packs.js';
import { refreshPicker } from './lp-picker.js';

const sync = () => { checkPacks(); refreshPicker(); };
document.addEventListener('store:update', sync);
// A whole pack went into the cart: show it.
document.addEventListener('pack:added', () => document.dispatchEvent(new CustomEvent('cart:open')));
document.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-lp-file]')) return;
  const files = [...e.target.files];
  e.target.value = '';
  photosToBuilder(files);
});
sync();
