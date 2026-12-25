// consent: get a cookie notice out of the way before measuring (signed-out visits meet one on most sites; people who use
// the site answered it long ago). Says no where the notice offers it; else takes the notice off the page. Never agrees to
// anything. → "rejected" | "removed" | null. no args
(() => {
  const NO = /^\W*(reject|decline|refuse|deny|disagree|no,? thanks|only (allow |use |accept )?(strictly )?(necessary|essential)|(strictly )?(necessary|essential)( cookies)? only|(use|allow|accept|keep) (only )?(strictly )?(necessary|essential)|continue without|do not (accept|consent)|don.t (accept|allow)|i do not accept|optional cookies off|alle ablehnen|ablehnen|tout refuser|refuser|rechazar|rifiuta)/i;
  const ABOUT = /cookie|consent|your privacy|gdpr/i;
  const KNOWN = '#onetrust-consent-sdk, #ccc, #CybotCookiebotDialog, #usercentrics-root, #qc-cmp2-container, #didomi-host, #truste-consent-track, .truste_overlay, .truste_box_overlay, [id^="sp_message_container"], .fc-consent-root, #cmpbox, #cmpbox2, #cookiescript_injected, .osano-cm-window, .cky-consent-container, .cky-overlay, #iubenda-cs-banner, #transcend-consent-manager, tiktok-cookie-banner, .cc-window, #cookie-law-info-bar, #cookie-banner, #gdpr-consent, [data-testid="cookie-policy-manage-dialog"]';
  const all = function* (root) { for (const e of root.querySelectorAll('*')) { yield e; if (e.shadowRoot) yield* all(e.shadowRoot); } };
  const shown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility === 'visible'; };
  const lifted = e => { const s = getComputedStyle(e); return /fixed|sticky|absolute/.test(s.position) || e.matches('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]'); };
  const host = e => { const r = e.getRootNode(); return r instanceof ShadowRoot ? r.host : null; };
  const words = e => (e.shadowRoot ? [...e.shadowRoot.children].map(x => x.innerText || '').join(' ') : e.innerText || '');
  const notices = new Set([...document.querySelectorAll(KNOWN)].filter(e => shown(e) || e.shadowRoot || [...e.children].some(shown)));
  for (const e of all(document.body)) if (lifted(e) && shown(e)) { const t = words(e);
    if (t.length > 20 && t.length < 6000 && ABOUT.test(t) && (e.querySelector('button, [role=button], a') || e.shadowRoot)) notices.add(e); }
  if (!notices.size) return 'null';
  for (const n of notices) for (const e of all(n.shadowRoot || n)) {
    if (!e.matches('button, [role=button], a, input[type=button], input[type=submit]') || !shown(e)) continue;
    const t = (e.innerText || e.value || e.getAttribute('aria-label') || '').trim();
    if (t.length < 60 && NO.test(t) && !(e.matches('a[href]') && !/^(#|javascript:|$)/.test(e.getAttribute('href')))) { e.click(); return '"rejected"'; } }
  for (const n of notices) (host(n) || n).remove();
  for (const e of [document.documentElement, document.body]) for (const [p, v] of [['overflow', 'auto'], ['position', 'static']])
    if (/hidden|fixed/.test(getComputedStyle(e)[p])) e.style.setProperty(p, v, 'important');
  return '"removed"';
})
