<script setup lang="ts">
import { computed, ref, toRaw, watchEffect } from "vue";
import type { Browser } from "webextension-polyfill-ts";
import { type AddState, JOBS_KEY, NO_STATE, SITES_KEY, type UserSite, ago, failLine, jobLine, live, originOf, siteOf, withUserSites } from "../../shared/AddSite";
import { DEFAULT_SETTINGS } from "../../shared/Constants";
import { OPACITY, autoAllowed, clampOpacity, glassOff, issueUrl, withSiteOff } from "../../shared/Glass";
import { sendMessageToAllTabs } from "../../shared/MessageHelper";
import { siteFor } from "../../shared/Registry";
import { saveSettings } from "../../shared/StorageHelper";
import type { Message } from "../../types/Message";
import type { Settings, Start } from "../load";

declare const browser: Browser;
const { start } = defineProps<{ start: Start }>();

const version = browser.runtime.getManifest().version;
const settings = ref<Settings>(start.settings);
const bundled = ref(start.bundled);
const userSites = ref(start.userSites);
const add = ref<AddState>(start.add);
const url = ref(start.url);

const host = computed(() => (url.value?.startsWith("http") ? new URL(url.value).hostname : undefined));
const origin = computed(() => originOf(url.value));
const site = computed(() => siteOf(host.value ?? ""));
const style = computed(() => (url.value ? siteFor(withUserSites([], bundled.value, userSites.value), url.value) : undefined));
const mine = computed(() => !!style.value && !bundled.value.includes(style.value));
const job = computed(() => add.value.jobs.find((j) => j.host === site.value));
const styleOff = computed(() => settings.value.disabledWebsites.some((w) => w.name === style.value?.name));

// the off switches: pages follow storage (content script refresh()), so these only save
const glassOn = computed(() => settings.value.glassEnabled !== false);
const siteOn = computed(() => !!host.value && !glassOff({ offDomains: settings.value.offDomains }, host.value));
const auto = computed(() => !style.value && !!host.value && autoAllowed(settings.value, host.value));
let waiting: number | undefined; // a dragged level not saved yet
const save = (change: Partial<Settings>) => {
	clearTimeout(waiting);
	waiting = undefined;
	settings.value = { ...toRaw(settings.value), ...change };
	saveSettings(toRaw(settings.value));
};
const setSite = (on: boolean) => save({ offDomains: withSiteOff(toRaw(settings.value.offDomains), host.value ?? "", !on) });
const setAuto = (on: boolean) => save({ autoDomains: withSiteOff(toRaw(settings.value.autoDomains), host.value ?? "", on) });

// what this page shows right now, in one line
const status = computed(() => {
	if (!glassOn.value) return "Off everywhere. Pages look as usual.";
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
const canRemove = computed(() => mine.value || !!settings.value.autoDomains?.includes(host.value ?? ""));

const MODES = [
	{ value: "auto", label: "Auto" },
	{ value: "dark", label: "Dark" },
	{ value: "light", label: "Light" },
] as const;
const mode = computed(() => (settings.value.glassThemeV2 ? settings.value.glassTheme : "auto"));
const setMode = (value: "auto" | "dark" | "light") => {
	sendMessageToAllTabs({ action: "changeGlassTheme", value });
	save({ glassTheme: value, glassThemeV2: true });
};
const setOpacity = (value: number) => {
	sendMessageToAllTabs({ action: "changeGlassOpacity", value }); // live while dragging; only the save waits
	settings.value.glassOpacity = value;
	clearTimeout(waiting);
	waiting = setTimeout(() => save({}), 500);
};
// a click beside the popup ends this page at once and used to take the waiting save with it: letting go of the slider
// saves, and so does closing
const flush = () => waiting !== undefined && save({});
window.addEventListener("pagehide", flush);

// the popup wears what it sets: same mode, same level as the pages
const lightDesktop = matchMedia("(prefers-color-scheme: light)");
const light = ref(lightDesktop.matches);
lightDesktop.addEventListener("change", (e) => {
	light.value = e.matches;
});
const level = computed(() => clampOpacity(settings.value.glassOpacity ?? OPACITY.default));
watchEffect(() => {
	const root = document.documentElement;
	root.dataset.tzGlass = mode.value === "auto" ? (light.value ? "light" : "dark") : mode.value;
	root.style.setProperty("--tz-glass-alpha", String(level.value / 100));
});

// changed elsewhere (Alt+Shift keys in another window, the helper) → show it, so this popup never saves a stale value back
browser.storage.onChanged.addListener((changes) => {
	const next = changes.transparentZenSettings?.newValue as Settings | undefined;
	// mid-drag the hand wins: the echo of an earlier save would pull the slider back
	if (next) settings.value = { ...DEFAULT_SETTINGS, ...next, ...(waiting !== undefined && { glassOpacity: settings.value.glassOpacity }) };
	if (changes[JOBS_KEY]) add.value = (changes[JOBS_KEY].newValue as AddState) ?? NO_STATE;
	if (changes[SITES_KEY]) userSites.value = (changes[SITES_KEY].newValue as Array<UserSite>) ?? [];
});

// prefilled GitHub form (origin only: paths can carry private ids); nothing is sent until the user sends it there
const openIssue = () => {
	if (!url.value) return;
	const u = new URL(url.value);
	const kind = style.value ? "site-bug" : "site-request";
	browser.tabs.create({ url: issueUrl(kind, { host: u.hostname, url: u.origin, version, theme: mode.value, opacity: settings.value.glassOpacity }) });
	window.close();
};
const openSettings = () => browser.runtime.openOptionsPage();
</script>

<template>
  <div class="popup">
    <header>
      <h1><svg viewBox="0 0 22 12" aria-hidden="true"><circle cx="6" cy="6.5" r="4"/><circle cx="16" cy="6.5" r="4"/><path d="M10 5.8q1-.8 2 0M2.2 5 1 4.2M19.8 5 21 4.2"/></svg>Glass Mode</h1>
      <button type="button" class="toggle" role="switch" aria-label="Glass everywhere" :aria-checked="glassOn" @click="save({ glassEnabled: !glassOn })"></button>
    </header>

    <section v-if="host" class="site">
      <div class="row">
        <h2 :title="host">{{ site }}</h2>
        <button v-if="style || (auto && !canRemove)" type="button" class="toggle" role="switch" :aria-label="`Glass on ${site}`" :aria-checked="siteOn" :disabled="!glassOn" @click="setSite(!siteOn)"></button>
      </div>

      <template v-if="!style && live(job)">
        <p class="note" role="status">{{ jobLine(job!, add.jobs) }}</p>
        <div class="bar" :class="{waiting: job!.state === 'queued'}"></div>
        <p class="note small">{{ job!.state === "running" ? `${ago(job!.started, Date.now())}. ` : "" }}You can close this and keep browsing.</p>
        <button type="button" class="action" @click="tell('cancelSite')">Cancel</button>
      </template>
      <template v-else-if="!style && job?.state === 'failed' && !auto">
        <p class="note" role="status">Not added. {{ failLine(job) }}</p>
        <button v-if="job.reason !== 'elsewhere' && job.reason !== 'private'" type="button" class="action" :disabled="!glassOn" @click="addSite">Try again</button>
        <button type="button" class="link" @click="setAuto(true)">Use untested auto glass</button>
      </template>
      <template v-else>
        <p class="note" role="status">{{ status }}</p>
        <template v-if="!style && !auto && siteOn">
          <button v-if="origin" type="button" class="action primary" :disabled="!glassOn" @click="addSite">Add this site</button>
          <p v-if="trouble" class="note small" role="alert">The helper on this computer did not answer. Pressing again turns on untested auto glass.</p>
          <p v-else class="note small">{{ origin ? (helper ? "Builds a style on this computer and tests it, while you browse." : "Turns on auto glass here at once.") : "This page can't be added. It is private, or the browser protects it." }}</p>
        </template>
        <button v-if="auto && origin && helper" type="button" class="action" :disabled="!glassOn" @click="addSite">Build a tested style</button>
        <button v-else-if="auto" type="button" class="link" @click="openIssue">Ask for a tested style on GitHub</button>
        <button v-if="canRemove" type="button" class="link" @click="removeSite">Remove from Glass Mode</button>
      </template>
    </section>
    <p v-else class="note">{{ glassOn ? "Glass works on web pages." : status }}</p>

    <section class="look" :inert="!glassOn" :class="{asleep: !glassOn}">
      <label class="row" for="glass-opacity"><span>Opacity</span><output>{{ level }}%</output></label>
      <input id="glass-opacity" class="range" type="range" :min="OPACITY.min" :max="OPACITY.max" :step="OPACITY.step" name="glass-opacity" :value="level" :style="{'--at': (level - OPACITY.min) / (OPACITY.max - OPACITY.min)}" @input="setOpacity(Number(($event.target as HTMLInputElement).value))" @change="save({})">
      <fieldset class="segments">
        <legend>Mode</legend>
        <label v-for="m in MODES" :key="m.value">
          <input type="radio" name="glass-theme" :value="m.value" :checked="mode === m.value" @change="setMode(m.value)">
          <span>{{ m.label }}</span>
        </label>
      </fieldset>
    </section>

    <footer>
      <button type="button" class="link" @click="openSettings">Settings</button>
      <button v-if="style" type="button" class="link" @click="openIssue">Report a problem</button>
    </footer>
  </div>
</template>
