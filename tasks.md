# Glass Mode tasks

Claims board for agent sessions. Goal + bar: [docs/NORTH-STAR.md](docs/NORTH-STAR.md). Lab + style rules:
[docs/GLASS.md](docs/GLASS.md). Linear GEN-213 (under GEN-207 "proof of work") = Nathan's high-level view; GEN-162 = stage 2. Detail lives here.
Claim: `[/]` + `@<session> <date>`. Done → `[x]`, drop tag. Claims > 2 days with no branch/session = stale, take over.
Private notes (site list, launch kit): `launch/` (gitignored, local).

## Now
- [x] Readable layers everywhere (runtime guard), auto glass on ordinary sites with a safe fallback, one-page architecture: on branch `portfolio/glass`
- [x] Reliability, desktop balance, coverage: on branch `portfolio/glass`, waiting for merge + release
- [ ] Google screens (Gmail, Calendar, Drive): not re-tested since 2026-12-25, the lab's copied login was ended by Google. The lab never copies a Google login again: needs a test account or a look by hand. Drive's toast `.g-Yd` and the Google bar's tooltip `.gb_ed` are fixed by rule, not seen open
- [/] Fix every fail from the strict full-suite run (2026-11-16) — see "Lab backlog" below @glass-backlog 2026-11-17
- [ ] Crawl every covered site (`./glasslab crawl NAME URL`), fix leftover-surface tables; add crawl entry URLs to screens.json
- [ ] Crawl: open non-link item views (issue peek, row expanders, settings tabs) — biggest remaining blind spot
- [x] Add this site: popup button, helper, first sites (branch `portfolio/glass-add`)
- [ ] Add job: a site's own full-window menu counts as a veil (anthropic.com); subsites with another design fail the whole host; logos inside menus the job opens aren't checked, only their words
- [x] `glasslab add`: agent sees three pages + menus, tested on four more; registers at the end, CRLF

- [ ] Lab: mismatched pairs — dark glass over BRIGHT wallpaper (+ light over dark), at Nathan's thin local floors too; Gmail was unreadable live 2026-11-17 (desktop said dark, wallpaper pastel) and no row covered it
- [x] Desktop (nixos/Yotland, not this repo): DMS light toggle left gsettings color-scheme at prefer-dark → every site's auto glass wrong; make the toggle sync it

## Sites to add
List: `launch/sites-to-add.md` (kept locally)

## Any site live
- [ ] Run crawl with auto glass forced on covered sites → per-site auto-vs-handwritten gap table
- [ ] X: sticky tab bar still see-through; Discord login: logo lost on light glass; Pocket Casts header fails in the lab only
- [ ] Auto glass: faint line icons and small grey captions on light glass (MS Learn, itch.io, MDN code): 48 → 34 of contrast
- [ ] Auto glass: pictures drawn by `background-image` keep their whole box as the site's; most shops end up nearly native
- [ ] A/B auto vs opaque on uncovered sites → default on if it wins

## Taste + launch (quality plan order)
- [ ] A/B votes (GEN-159): rig built, 0 votes — needs Nathan; ask once, don't block on it
- [x] In-browser "add this site" button, shorter popup
- [ ] `WebInspector.ts` (pick backgrounds to hide) has no button any more: delete it and `siteSpecificSettings.backgroundSelectors`, or bring it back
- [ ] Week-long bar (GEN-164) → launch (GEN-76)

## Lab backlog (strict suite 2026-11-16: 62/497 default rows fail; run `./glasslab test FILTER`)
Look at each render first: the slab rule is new, a hit may be an image/brand area that should be exempt.
- [ ] chatgpt: style not applying at all (surface 0 %, 96 % slab) — site changed or logged-out shell
- [ ] claude.ai: Cloudflare wall in lab (GEN-112) → replay/corpus
- [ ] gcal week/month/event: one hidden layer at surface 46 %, text 50 %
- [ ] spotify home: 19 % slab (dark); artist: OneTrust cookie banner 33 % slab
- [ ] ddg home search suggestions: 20 % slab, contrast 0 % (light)
- [ ] gdrive my-drive/recent: 6–8 % slab (+ contrast 81 % light)
- [ ] notion careers/what's new: 5–9 % slab
- [ ] substack home: white-on-light fixed (1.0.13, --g-inverse); left: 42 % of text on photos trips exempt-share gate (feed), red menu label Lc 45/46
- [ ] linear issue page: contrast 16 % light
- [ ] gemini: an open chat not looked at since the redesign (the account has none); dark page theme only simulated
- [ ] x profile 5 % slab · discord login 2 % slab · youtube music menu see-through .68 (unblurred)
- [ ] autoglass: bbc 6 % slab + contrast 82 % light; mdn `<details>` 4 % slab, code-example layers 83 %; onthemarket contrast 88 %
- [ ] slider extremes (α .10/.90) fail widely (gcal, gmail, reader, claude, substack): user's trade below default, review after taste votes

## Done (recent)
- [x] 2026-11-27 Substack writer: editor buttons/chips (hashed classes) + dark feed cards → `--g-inverse` (1.0.13); lab screens substack-editor/dashboard
- [x] 2026-11-16 crawl, logged-in lab (site storage), slab rule, blurred-or-solid, veil, animation settle
- [x] 2026-11-16 Linear lanes (1.0.11), composers (1.0.12); 2026-11-11 cards (1.0.9), new-issue modal (1.0.10)
