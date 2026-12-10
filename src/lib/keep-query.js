/**
 * `href` with the query string of the page added (utm_*, fbclid…, left exactly
 * as it is). What href already asks for wins over the same name in the page's
 * address. Pure and without imports: KeepQuery.astro writes it into the page.
 */
export function withQuery(href, search) {
  const cut = href.indexOf('#');
  const hash = cut < 0 ? '' : href.slice(cut);
  const [path, own = ''] = (cut < 0 ? href : href.slice(0, cut)).split('?');
  const name = (part) => part.split('=')[0];
  const mine = own.split('&').filter(Boolean);
  const rest = search.replace(/^\?/, '').split('&').filter((x) => x && !mine.some((m) => name(m) === name(x)));
  const all = [...mine, ...rest].join('&');
  return path + (all ? `?${all}` : '') + hash;
}
