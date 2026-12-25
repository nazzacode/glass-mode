<script setup lang="ts">
import { computed, onMounted, ref, toRaw } from "vue";
import type { Browser } from "webextension-polyfill-ts";
import { type AddState, JOBS_KEY, NO_STATE, SITES_KEY, type UserSite, ago, failLine, jobLine, live, originOf, siteOf, withUserSites } from "../../shared/AddSite";
import { DEFAULT_SETTINGS } from "../../shared/Constants";
import { autoAllowed, glassOff, issueUrl, withSiteOff } from "../../shared/Glass";
import { sendMessageToAllTabs } from "../../shared/MessageHelper";
import { siteFor } from "../../shared/Registry";
import { getContentScripts, loadSettings, saveSettings } from "../../shared/StorageHelper";
import type { SupportedWebsite } from "../../types/ContentScripts";
import type { ExtensionSettings } from "../../types/ExtensionSettings";
import type { Message } from "../../types/Message";

declare const browser: Browser;
type Settings = ExtensionSettings["transparentZenSettings"];
let inputDebounce: number;

const version = browser.runtime.getManifest().version;
const settings = ref<Settings | null>(null);
const bundled = ref<Array<SupportedWebsite>>([]);
const userSites = ref<Array<UserSite>>([]);
const add = ref<AddState>(NO_STATE);
const url = ref<string>();

const host = computed(() => (url.value?.startsWith("http") ? new URL(url.value).hostname : undefined));
const origin = computed(() => originOf(url.value));
const site = computed(() => siteOf(host.value ?? ""));
const style = computed(() => (url.value ? siteFor(withUserSites([], bundled.value, userSites.value), url.value) : undefined));
const mine = computed(() => !!style.value && !bundled.value.includes(style.value));
const job = computed(() => add.value.jobs.find((j) => j.host === site.value));
const styleOff = computed(() => settings.value?.disabledWebsites.some((w) => w.name === style.value?.name));

// the off switches: pages follow storage (content script refresh()), so these only save
const glassOn = computed(() => settings.value?.glassEnabled !== false);
const siteOn = computed(() => !!host.value && !glassOff({ offDomains: settings.value?.offDomains }, host.value));
const auto = computed(() => !style.value && !!host.value && autoAllowed(settings.value, host.value));
const save = (change: Partial<Settings>) => {
	settings.value = { ...(toRaw(settings.value) as Settings), ...change };
	saveSettings(toRaw(settings.value));
};
const setSite = (on: boolean) => save({ offDomains: withSiteOff(toRaw(settings.value?.offDomains), host.value ?? "", !on) });
const setAuto = (on: boolean) => save({ autoDomains: withSiteOff(toRaw(settings.value?.autoDomains), host.value ?? "", on) });

// what this page shows right now, in one line
const status = computed(() => {
	if (!siteOn.value) return "Glass is off here.";
	if (styleOff.value) return "This style is switched off in Settings.";
	if (mine.value) return "Glass, added by you and tested.";
	if (style.value) return "Glass.";
	return auto.value ? "Auto glass: a quick guess, not tested." : "No glass yet.";
});

// ---- add this site: with the helper a tested style is built here; without it auto glass goes on at once ----
const helper = computed(() => add.value.helper === "ready");
const tell = (action: Message["action"]) => browser.runtime.sendMessage({ action, value: origin.value });
const trouble = ref(false);
const addSite = async () => {
	if (helper.value) trouble.value = !(await tell("addSite"));
	else setAuto(true);
};
const removeSite = () => (mine.value ? tell("removeSite") : setAuto(false));
const canRemove = computed(() => mine.value || !!settings.value?.autoDomains?.includes(host.value ?? ""));

const MODES = [
	{ value: "auto", label: "Auto" },
	{ value: "dark", label: "Dark" },
	{ value: "light", label: "Light" },
] as const;
const mode = computed(() => (settings.value?.glassThemeV2 ? settings.value.glassTheme : "auto"));
const setMode = (value: "auto" | "dark" | "light") => {
	sendMessageToAllTabs({ action: "changeGlassTheme", value });
	save({ glassTheme: value, glassThemeV2: true });
};
const setOpacity = (value: number) => {
	sendMessageToAllTabs({ action: "changeGlassOpacity", value }); // live while dragging; only the save waits
	if (settings.value) settings.value.glassOpacity = value;
	clearTimeout(inputDebounce);
	inputDebounce = setTimeout(() => save({}), 500);
};

// changed elsewhere (Alt+Shift keys in another window, the helper) → show it, so this popup never saves a stale value back
browser.storage.onChanged.addListener((changes) => {
	const next = changes.transparentZenSettings?.newValue as Settings | undefined;
	if (next && settings.value) settings.value = { ...DEFAULT_SETTINGS, ...next };
	if (changes[JOBS_KEY]) add.value = (changes[JOBS_KEY].newValue as AddState) ?? NO_STATE;
	if (changes[SITES_KEY]) userSites.value = (changes[SITES_KEY].newValue as Array<UserSite>) ?? [];
});

onMounted(async () => {
	const [[tab], saved, scripts, stored] = await Promise.all([browser.tabs.query({ active: true, currentWindow: true }), loadSettings(), getContentScripts(), browser.storage.local.get([JOBS_KEY, SITES_KEY])]);
	url.value = tab?.url;
	bundled.value = scripts?.supportedWebsites ?? [];
	add.value = (stored[JOBS_KEY] as AddState) ?? NO_STATE;
	userSites.value = (stored[SITES_KEY] as Array<UserSite>) ?? [];
	settings.value = { ...DEFAULT_SETTINGS, ...saved };
});

// prefilled GitHub form (origin only: paths can carry private ids); nothing is sent until the user sends it there
const openIssue = () => {
	if (!url.value) return;
	const u = new URL(url.value);
	const kind = style.value ? "site-bug" : "site-request";
	browser.tabs.create({ url: issueUrl(kind, { host: u.hostname, url: u.origin, version, theme: mode.value, opacity: settings.value?.glassOpacity }) });
	window.close();
};
const openSettings = () => browser.runtime.openOptionsPage();
</script>

<template>
  <div class="popup" v-if="settings">
    <header>
      <h1>Glass Mode</h1>
      <button type="button" class="toggle" role="switch" aria-label="Glass everywhere" :aria-checked="glassOn" :class="{active: glassOn}" @click="save({ glassEnabled: !glassOn })"></button>
    </header>

    <p v-if="!glassOn" class="note">Off everywhere. Pages look as in any browser.</p>
    <template v-else>
      <section v-if="host" class="site">
        <div class="row">
          <h2 :title="host">{{ site }}</h2>
          <button v-if="style || (auto && !canRemove)" type="button" class="toggle" role="switch" :aria-label="`Glass on ${site}`" :aria-checked="siteOn" :class="{active: siteOn}" @click="setSite(!siteOn)"></button>
        </div>

        <template v-if="!style && live(job)">
          <p class="note" role="status">{{ jobLine(job!, add.jobs) }}</p>
          <div class="bar" :class="{waiting: job!.state === 'queued'}"></div>
          <p class="note small">{{ job!.state === "running" ? `${ago(job!.started, Date.now())}. ` : "" }}You can close this and keep browsing.</p>
          <button type="button" class="action" @click="tell('cancelSite')">Cancel</button>
        </template>
        <template v-else-if="!style && job?.state === 'failed' && !auto">
          <p class="note" role="status">Not added. {{ failLine(job) }}</p>
          <button v-if="job.reason !== 'elsewhere' && job.reason !== 'private'" type="button" class="action" @click="addSite">Try again</button>
          <button type="button" class="link" @click="setAuto(true)">Use untested auto glass</button>
        </template>
        <template v-else>
          <p class="note" role="status">{{ status }}</p>
          <template v-if="!style && !auto && siteOn">
            <button v-if="origin" type="button" class="action primary" @click="addSite">Add this site</button>
            <p v-if="trouble" class="note small" role="alert">The helper on this computer did not answer. Pressing again turns on untested auto glass.</p>
            <p v-else class="note small">{{ origin ? (helper ? "Builds a style on this computer and tests it, while you browse." : "Turns on auto glass here at once.") : "This page can't be added. It is private, or the browser protects it." }}</p>
          </template>
          <button v-if="auto && origin && helper" type="button" class="action" @click="addSite">Build a tested style</button>
          <button v-else-if="auto" type="button" class="link" @click="openIssue">Ask for a tested style on GitHub</button>
          <button v-if="canRemove" type="button" class="link" @click="removeSite">Remove from Glass Mode</button>
        </template>
      </section>
      <p v-else class="note">Glass works on web pages.</p>

      <section class="look">
        <label class="row" for="glass-opacity"><span>Opacity</span><output>{{ settings.glassOpacity }}%</output></label>
        <input id="glass-opacity" type="range" min="10" max="90" step="5" name="glass-opacity" :value="settings.glassOpacity" @input="setOpacity(Number(($event.target as HTMLInputElement).value))">
        <fieldset class="segments">
          <legend>Mode</legend>
          <label v-for="m in MODES" :key="m.value">
            <input type="radio" name="glass-theme" :value="m.value" :checked="mode === m.value" @change="setMode(m.value)">
            <span>{{ m.label }}</span>
          </label>
        </fieldset>
      </section>
    </template>

    <footer>
      <button type="button" class="link" @click="openSettings">Settings</button>
      <button v-if="style" type="button" class="link" @click="openIssue">Report a problem</button>
    </footer>
  </div>
</template>
