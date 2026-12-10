// Posters that share an id in the sheet. An order carries only the id, so the
// wrong poster could be printed. The build only warns: the sheet is where it is fixed.

/** -> [{ id, names }] for every id used by more than one poster. */
export function duplicateIds(products) {
  const byId = new Map();
  for (const p of products ?? []) {
    const id = String(p?.id ?? '').trim();
    if (!id) continue;
    const name = typeof p.name === 'object' ? p.name?.en || p.name?.fr || p.name?.ar : p.name;
    byId.set(id, [...(byId.get(id) ?? []), String(name || '(no name)').replace(/\s+/g, ' ').trim()]);
  }
  return [...byId].filter(([, names]) => names.length > 1).map(([id, names]) => ({ id, names }));
}

/** The warning GitHub shows on the run, or '' when every id is unique. */
export function duplicateWarning(products) {
  const dup = duplicateIds(products);
  if (!dup.length) return '';
  const list = dup.map(({ id, names }) => `${id} = ${names.map((n) => `"${n}"`).join(' and ')}`).join('; ');
  return `::warning::catalog: posters sharing an id in the sheet (an order could print the wrong one). Give each its own id: ${list}`.replace(/%/g, '%25');
}
