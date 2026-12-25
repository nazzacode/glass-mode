# Add this site

Open the popup on a site without glass and press Add this site.

**Without the helper** automatic glass goes on for that site at once. It is a quick guess and nobody tested it. The popup says so, offers a prefilled GitHub form to ask for a tested style (you send it yourself), and has Remove.

**With the helper** a style is built and tested on your computer while you browse. If it passes, the site turns to glass in the tabs you have open. If not, the site stays as it was and the popup says why. Closing the browser doesn't stop a running job.

## What the helper does

1. Opens the site's front page in a separate, invisible browser. Always signed out: it never reads your cookies. It answers cookie notices with no.
2. Works out which colours and tokens paint the site, and writes a first style.
3. Tests three pages and the menus on them, dark and light: text contrast, leftover solid blocks, see-through menus, unreadable labels, and logos and icons that were visible on the site itself and no longer are.
4. Has Claude Code edit the style, tests again, and keeps the edit only if the result is better.
5. Tests up to four more pages.

It uses your Claude Code login, so it costs some of your usage. Another command line agent works too: set `GLASSLAB_AGENT`.

Pages behind a sign-in are not tested, because the helper is signed out.

## Install the helper

Linux only. NixOS or Home Manager: import `nix/helper.nix` from this repo.

```nix
{ imports = [ ./glass-mode/nix/helper.nix ]; programs.glass-mode-helper.enable = true; }
```

Anything else needs Python 3 with websockets, Pillow, numpy and brotli, Node 22, Claude Code, and this repo:

```sh
npm ci && npm run build
./glasslab helper install
./glasslab helper serve      # keep it running, for example as a user service
```

Zen as a Flatpak also needs to see the helper's folder (the Nix module does this):

```sh
flatpak override --user --filesystem='~/.mozilla/native-messaging-hosts:ro' app.zen_browser.zen
```

Then restart the browser once, open Glass Mode's settings and press Connect the helper. The browser asks for permission to exchange messages with another program.

## Where things are

`~/.local/share/glass-mode/sites/HOST/` holds the styles in use, `attempts/HOST/` the last attempt with its report and pictures, passed or not.

To put a passed site into this repo: `./glasslab adopt ~/.local/share/glass-mode/attempts/HOST "Name"`.

## Safety

- The browser sends the helper the site's address (`https://www.example.org`) and nothing else: no path, no search terms, no page text. The helper checks it again, and refuses anything that isn't a public https site, including public names that point into your own network.
- The style writer gets selectors, colours and measurements. Never the visible text of a page, nor the names of its menus. Class names come from the site, so a site could try to talk to it that way. It can only read and edit a temporary copy of one style file and the shared tokens.
- A style can't load or send anything. Both the helper and the extension refuse `url()`, foreign imports, `attr()` and the like, also when written with escapes (`tools/glasslab/fixtures/lint.json`).
- The connection is off until you allow it (optional permission). Web pages can't use it.
