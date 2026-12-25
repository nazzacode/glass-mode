# How Glass Mode works, and where it is going

Goal: switch it on and every site is glass over your desktop, readable, on every page and in every menu. You say
"perfect" and never turn it off. Today a list of sites has a hand-made style; the rest can use auto glass.

## The parts

A page goes through four steps. Each is one small module in `src/main/`.

1. Which style? `transparent-zen.ts` looks the address up in `data/ContentScripts.json`, again on every address change.
   Listed → its file in `styles/websites/`. Not listed and auto glass on → step 2. Otherwise the page gets the plain
   opaque canvas any browser gives it.
2. Auto glass, `modules/autoglass/`. `engine.ts` measures boxes and text, `classify.ts` decides (no DOM, unit-tested),
   marks go on as `data-tz-tier` and `data-tz-ink`. Three rules keep it safe:
   - It follows the page's own side. A light site stays light on a dark desktop, as in any browser. Turning it dark
     lost headlines over pictures and dark logos.
   - It touches only what agrees with that side. Brand colours, dark bands on a light page, pictures and whatever sits
     on them stay the site's.
   - It reads the result 0.4, 1.5 and 4 s in. When more than 5 % of the visible text reads worse than on the bare page
     it does less: `full` → `tint` (page background only) → `native` (nothing). `<html data-tz-auto>` says which.
3. Readable layers, `modules/guard/`, on every page with glass, listed or not. Anything lying over content with text on
   it (menu, dialog, tooltip, drawer, sticky bar; portals, top layer, shadow roots) is measured in the frame it appears.
   If more than 10 % of what is beneath shows (50 % when blurred), `rules.ts` picks a pane: popover or bar tier with a
   blur, or near-solid. Dark letters on a dark pane get a light one. Only the pane is painted, never the window.
4. `styles/shared/glass.css` paints it all: one set of tiers, inks and floors for hand-made styles, auto glass and the
   guard. Sites, engine and guard choose a tier; none of them picks an alpha.

## Why menus went see-through

A `backdrop-filter` sees only what its nearest backdrop root paints. A menu inside a blurred header, or inside a wrapper
with `filter`, `clip-path`, a mask, a blend mode or `will-change: opacity`, blurs nothing, and the page stays sharp
behind it. Popper-style libraries leave such wrappers everywhere. There the guard uses a near-solid pane. The other
causes: panels cleared by a style and shown by `:hover` (no attribute changes, no role), content sliding under a bar
later, and a site's own background transition fading the pane in.

## The bar

A site passes when, in both themes and over the darkest and the brightest wallpaper:

- text and icons the site itself shows stay readable (pixels against the site's own render);
- no layer over content lets it through sharp, and no layer frosts the whole window;
- no big panel keeps the site's own colour (hand-made styles only; auto glass may leave one).

`./glasslab test` checks listed screens and the menus they open, `crawl` a whole app, `readable` any address, signed out.
`tools/glasslab/web/tune.txt` is for fixing against; `heldout.txt` is only ever measured. Numbers are the floor: look at
the renders, and Nathan's eye decides thickness, blur and defaults.

A site without a style: one button in the popup builds and tests one on your computer ([ADD-A-SITE.md](ADD-A-SITE.md)).

## Still open

- Auto glass is off by default. Of 65 ordinary sites, signed out, 49 are readable in both themes (21 before; 2026-12-25). On
  the 34 held-out ones 26 (9 before). It becomes the default at 95 % of a fresh held-out list, with no see-through layer.
- What fails now is mostly faint line icons and small grey text on light glass. Pages made of pictures get little glass.
- Apps behind a login are measured only through hand-made styles, with `GLASSLAB_LOGINS`.
- Canvas apps and cross-origin frames can't be read, by the engine or the lab. They stay as the site made them.
- Bot-walled sites can't be measured headless: `./glasslab corpus` replays pages recorded in daily use.
