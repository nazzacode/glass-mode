// the same check as tools/glasslab/pipeline.py lint_css, run again here: a style built on this computer reaches pages only
// if it loads nothing and leaks nothing. Both sides run tools/glasslab/fixtures/lint.json. Pure → lint.test.ts
const UNSAFE = /url\s*\(|image(-set)?\s*\(|src\s*\(|cross-fade\s*\(|element\s*\(|attr\s*\(|paint\s*\(|expression\s*\(|javascript:|-moz-binding|behavior\s*:|@(import|charset|namespace|font-face|-moz-document|document)|<\//i;
const SHARED = /^@import url\("\.\.\/shared\/([\w-]+\.css)"\);\s*$/;
const MAX_CSS = 200_000;

/** CSS escapes read as the browser reads them: \75rl( is url( */
const unescaped = (css: string): string =>
	css
		.replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => {
			const code = Number.parseInt(hex, 16);
			return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
		})
		.replace(/\\(.)/g, "$1");

/** a site style as the extension inserts it: the shared files it imports + its own rules; null = refused */
export const checkedStyle = (css: string): { shared: Array<string>; code: string } | null => {
	const lines = css.split(/\r\n|\r|\n|\f/);
	const shared = lines.map((l) => SHARED.exec(l.trim())?.[1]).filter((f): f is string => !!f);
	const code = lines.filter((l) => !SHARED.test(l.trim())).join("\n");
	if (css.length > MAX_CSS || UNSAFE.test(code) || UNSAFE.test(unescaped(code))) return null;
	return { shared: shared.map((f) => `styles/shared/${f}`), code };
};
