import { createApp } from "vue";
import Popup from "./components/Popup.vue";
import { load } from "./load";

// read first, draw once. The browser shows the popup at DOMContentLoaded (or after 200 ms) at the size it has then, and a
// module's top-level await holds DOMContentLoaded back: it opens finished. Drawn after, it opened as an empty strip and jumped
createApp(Popup, { start: await load() }).mount("#popup");
