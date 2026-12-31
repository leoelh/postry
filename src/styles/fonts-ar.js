// Arabic fonts, written into the <head> of Arabic pages only (Base.astro), so
// the other languages do not even carry their CSS. Arabic characters only:
// Latin letters and digits use Manrope and Cormorant Garamond (fonts.css).
// Headings: Noto Kufi Arabic (SIL Open Font License), two weights cut from the
// variable font; 600-900 share the bold file. Text: IBM Plex Sans Arabic.
import kufi400 from '../assets/fonts/noto-kufi-arabic-arabic-400.woff2?url';
import kufi700 from '../assets/fonts/noto-kufi-arabic-arabic-700.woff2?url';
import plex400 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2?url';
import plex600 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2?url';

const ARABIC = 'U+0600-06FF,U+0750-077F,U+0870-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FEFC';
const face = (family, weight, url) =>
  `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${weight};src:url(${url}) format('woff2');unicode-range:${ARABIC}}`;

export const AR_FONT_CSS = [
  face('Noto Kufi Arabic Variable', '100 500', kufi400),
  face('Noto Kufi Arabic Variable', '600 900', kufi700),
  face('IBM Plex Sans Arabic', '400', plex400),
  face('IBM Plex Sans Arabic', '600', plex600),
].join('');
export { kufi400 as AR_DISPLAY_FONT }; // the titles' weight (500)
