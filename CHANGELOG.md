# Changelog

Installed copies update themselves within a day (about:addons → Check for Updates: now).

## 1.1.1

YouTube's video was blurred. The check for readable menus, new in 1.1.0, took the player's own text layer for a menu and
frosted it. Text and controls on a film are now left to their player, on every site. YouTube's ambient light is off on
glass: it left a dark box around the page.

## 1.1.0

**The popup is made of the glass it controls.** Same colours as the pages, no blue; it follows light and dark and shows the
level as you drag. Switching glass off no longer folds it up. The panel on Alt+Shift+G matches.

Three faults in it are fixed. A level set just before clicking away was lost. On a busy computer it opened as an empty strip
and jumped to size. It loaded a code editor it did not need.

New icon: a pair of glasses, drawn for 16 px, one version for light toolbars and one for dark.

Menus can always be read. A menu that opens inside a frosted bar can't blur the page behind it, so the page showed
through its text. Glass Mode now checks every menu, dialog, tooltip and sticky bar as it appears, on every site with
glass, and makes it frosted or solid enough.

Automatic glass (off by default) is new underneath:

- It keeps a light site light and a dark site dark. Turning them round hid headlines on pictures and dark logos.
- It leaves brand colours, pictures and the text on them alone.
- It reads its own result. If text got harder to read, it tints only the page background, or leaves the page as it was.

GitHub's top menus, signed out, are no longer see-through, and its "Sign up" button has its label back.

Glass now turns on when it should. Six causes of "sometimes it works" are fixed, each with a test:

- A slow image or advert no longer holds the glass back until the whole page has finished loading.
- Pages that rebuild themselves after loading (most web apps) keep their glass.
- Moving between sections of an app picks the right style each time, without a reload.
- Going back to a page shows the current opacity, not the one from when you left it.
- Automatic glass survives a site replacing its whole page body.
- Google's sign-in pages were getting Gmail's or Calendar's style. They have their own now.

Gemini is glass again: Google rebuilt its sidebar, menus and search window, and they had turned into solid blocks. In Drive,
the short messages at the bottom can be read on glass, and so can the tooltips of Google's top bar.

Notion works again at its new address, app.notion.com.

New sites: GOV.UK and its services, Luma, Zen docs, Pocket Casts, OpenRouter, LinkedIn, Google sign-in and Amazon.
They were tested signed out, so signed-in pages may still have solid patches.

Linear's home page, Spotify's home and search, and DuckDuckGo's Search Assist lost the solid blocks they had picked up
from recent redesigns. The opacity slider now lands exactly on the number it shows.

**Add this site.** On a site without glass the popup has one button. It turns on automatic glass for that site, or, with
the helper installed (docs/ADD-A-SITE.md), builds a style on your computer, tests it while you browse, and turns the
site to glass if it passes. Remove takes it away again.

New sites made this way: BBC, Netlify, AbeBooks, Zen Browser, Vimium, Anthropic and claude.com, tested signed out.

The popup is shorter: this site, opacity, light or dark. Lists and custom styles are in Settings.

## 1.0.13

**Substack: the writer app reads again.** In the post editor, Preview, Settings, Version history, Info, Edit LaTeX and
the author chip were blank white pills: their grey stayed while the label turned white. They're frosted buttons now.
In the feed, quote and article cards Substack draws dark had gone light with white text on top; they stay dark now.

## 1.0.12

**Linear: no black boxes around the message boxes.** The "Ask Linear…" box on the Agent page, Loops and comment
boxes were painted dark by Linear's theme and skipped the glass. They're frosted fields now.

## 1.0.11

**Linear: no more dark bars across boards.** Swimlane headers ("No assignee", project lanes) were painted by Linear
with fixed colours that skipped the glass, so they stayed solid theme-coloured bands. They're frosted glass now.

## 1.0.10

**Linear: the new-issue window stays glass.** Opening "New issue" frosted the whole window over and put the box under
two veils, so everything went solid. Now only the box is frosted glass, and the board behind it just dims slightly.

## 1.0.9

**Linear: no more black boxes on boards.** Board and project cards were the thick "raised" tint stacked on the reading
pane, which over a bright wallpaper read as near-black slabs. They're now frosted fills with a hairline edge, so the
board stays one sheet of glass and the cards sit on it.

## 1.0.8

**Anna's Archive**, on every mirror domain (.li, .pk, .gl, .org…). The page reads on glass end to end: header,
sidebar and cards, with the blog list and inputs as frosted rows. The coloured library bar and blue buttons keep their
colours, and the payment notice is a card with an orange edge. Search result pages aren't styled from real pages yet:
the lab only gets Anna's bot wall, so this was built from the pages in your browser cache.

![Anna's Archive, dark glass](docs/changelog/1.0.8/annas-archive-home.dark.jpg)

**Glass Mode's own website goes clear.** It used to draw a wallpaper picture behind fake glass. With the extension on,
your real desktop shows through instead: the sidebar sits on the frame and the article on the reading pane.

![The Glass Mode site, dark glass](docs/changelog/1.0.8/glass-mode-site-sites.dark.jpg)

## 1.0.7

**Works in Progress.** The magazine's articles read on glass: the page sits on the reading tint, the header frosts as
the article scrolls under it, and the slide-out menu, cookie dialog and "Get the print magazine" card are frosted
panels. The newsletter and magazine boxes are cards, the yellow buttons stay yellow, and the line-art masthead and
icons turn white on dark glass. Photos keep their colours.

| Dark | Light |
|---|---|
| ![Works in Progress, dark glass](docs/changelog/1.0.7-wip/works-in-progress-article.dark.jpg) | ![Works in Progress, light glass](docs/changelog/1.0.7-wip/works-in-progress-article.light.jpg) |

## 1.0.6

**No more sharp text behind bars and menus.** A header, toolbar or side panel that the page scrolls under now turns to
frosted glass instead of staying clear, so whatever passes beneath it blurs out of the way of its own labels. Menus,
dropdowns and dialogs that open over the page get the same treatment, a little thicker. This works on every styled
site, not just the ones fixed by hand: it showed up on YouTube, Reddit, YouTube Music, Gmail, X, Substack and GitHub.

**Readwise Reader**
- The top bar of an open document no longer shows the article through it.
- The sidebar that slides over the article is frosted glass, not clear.
- The library list sits on the content tint, so its text has the same backing as the reader pane.

**New popup**, in Glass Mode's own glass colours and system font, light and dark. What you use every day is on top:
on/off, opacity, Auto/Dark/Light, this site on/off, and one button to report a problem or request the site. Everything
else is under "More".

![Popup: 1.0.5 left, 1.0.6 right](docs/changelog/1.0.6-popup.png)

## 1.0.5

- The opacity slider moves pages while you drag (was 500 ms behind), and its whole range does something: 10 % is
  properly clear, 90 % near solid. The default 45 % looks the same.
- Power Thesaurus, both its themes.
