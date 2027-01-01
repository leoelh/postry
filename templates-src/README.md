# Postry photo templates (source files)

Templates made in Canva by Mohamed, already prepared for the "Design your gift" editor.
Everything here is A4 shaped (1 : 1.414). A3 uses the same files, rendered bigger.

Each folder has:
- `design.svg`: the design. Photo slots are `<image data-slot="N" id="slot-N">` (reading order) showing a grey placeholder. Put the customer photo in the slot's `href`: it fills the slot, centred (`preserveAspectRatio="xMidYMid slice"`). Keep all clip-paths, masks and transforms.
- `map.json`: the page box (`viewBox` = x, y, width, height), each photo slot (box on the page, `imageLocal` = the slot image's own box for move and zoom, `rotation`, `bw`), and the editable text fields.
- `preview.png`: the empty template, 849 × 1200.
- `notes.txt`: category, photo count, editable text, main colours, notes.

Editable text:
- `message` (Birthday kraft tag, Birthday letter note): the customer's own message. Box, rotation, max characters and lines, inks and fonts are in `map.json`. Draw it as SVG text inside the box and shrink it to fit.
- `year` (both vision boards, Photo dump 2026, Photo dump October): an SVG `<text id="text-year">` already in `design.svg`. Change its text; `textLength` keeps it the same width. Fonts: see `font` in `map.json` (Google Fonts: Playfair Display, Anton, Poppins); bundle them.

- `rewrite` (Love in Bloom, Birthday scrapbook, Our love story, the three newer vision boards, Birthday heart, The Summer of Us, Movie of us): every text of the
  design is one of these and can be rewritten. They are not in `design.svg`; `src/lib/gift-lines.js` draws them, on the phone and for the print file. In `map.json`:
  `x`, `y` (the middle of its lines, on the letters' feet), `rot`, `size`, `w`, `h`, `font` (a style of gift-lines.js; `cutout` = letters cut out of magazines),
  `default` (one text, or one per language), `label` (its name in the editor), `own: true` when our example must be replaced by the customer's own words.

In the first 21 designs, all other text is drawn as shapes and can't be changed.

`make-it-yours` is different: it has no design.svg. The customer chooses everything (1 to 12 photos, layout, photo shape,
background colour, a photo behind everything with its opacity, up to 8 texts, up to 12 decorations) and `src/lib/gift-free.js` draws it, on the phone and for the print file.

`index.json` lists all templates with their category, photo count and text fields.
Categories used: couples, friends-birthdays, family-baby, minimal-text.
