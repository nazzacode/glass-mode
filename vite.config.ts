import vue from "@vitejs/plugin-vue";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
	root: "src/",
	base: "",
	build: {
		target: "es2022", // popup.ts awaits at the top level
		sourcemap: true,
		outDir: "dist",
		emptyOutDir: true,
		rollupOptions: {
			input: {
				popup: resolve(dirname("./"), "src/popup/popup.html"),
				settings: resolve(dirname("./"), "src/settings/settings.html"),
				background: resolve(dirname("./"), "src/worker/background.ts"),
			},
			output: {
				entryFileNames: "[name].js",
				chunkFileNames: "[name].js",
				assetFileNames: "[name].[ext]",
				dir: "dist",
			},
		},
	},
	server: {
		port: 3000,
		open: "http://localhost:3000/popup.html",
	},
	plugins: [vue()],
});
