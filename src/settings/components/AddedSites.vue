<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { Browser } from "webextension-polyfill-ts";
import { type AddState, JOBS_KEY, NO_STATE, SITES_KEY, type UserSite } from "../../shared/AddSite";
import { REPO } from "../../shared/Glass";

declare const browser: Browser;

const add = ref<AddState>(NO_STATE);
const sites = ref<Array<UserSite>>([]);
const sorted = computed(() => [...sites.value].sort((a, b) => a.host.localeCompare(b.host)));

const read = async () => {
	const s = await browser.storage.local.get([JOBS_KEY, SITES_KEY]);
	add.value = (s[JOBS_KEY] as AddState) ?? NO_STATE;
	sites.value = (s[SITES_KEY] as Array<UserSite>) ?? [];
};
onMounted(read);
browser.storage.onChanged.addListener((changes) => (changes[JOBS_KEY] || changes[SITES_KEY]) && read());

// the permission prompt needs the click itself: ask first, then connect
const connect = async () => {
	if (await browser.permissions.request({ permissions: ["nativeMessaging"] })) await browser.runtime.sendMessage({ action: "connectHelper" });
};
const remove = (host: string) => browser.runtime.sendMessage({ action: "removeSite", value: `https://${host}` });
</script>

<template>
  <section id="added-sites">
    <h2 class="headline">Sites you added</h2>
    <p class="description" v-if="add.helper === 'ready'">The helper is connected. "Add this site" builds a style on this computer and tests it before it is used.</p>
    <template v-else>
      <p class="description">
        <template v-if="add.helper === 'missing'">The helper did not answer. Check that it is installed and running.</template>
        <template v-else>"Add this site" turns on untested auto glass. With the helper installed, it builds a style on this computer and tests it first.</template>
        <a :href="`https://github.com/${REPO}/blob/release/docs/ADD-A-SITE.md`">How to install it</a>
      </p>
      <div class="setting"><button type="button" class="button" id="connect-helper" @click="connect">{{ add.helper === "missing" ? "Try again" : "Connect the helper" }}</button></div>
    </template>
    <div class="setting" v-if="sorted.length">
      <span class="label">Tested styles</span>
      <ul class="value-list">
        <li v-for="s in sorted" :key="s.host">
          {{ s.host }}
          <button type="button" class="remove-button" :aria-label="`Remove ${s.host}`" @click="remove(s.host)"><img src="../../../assets/icons/x-mark.svg" alt="" /></button>
        </li>
      </ul>
    </div>
  </section>
</template>
