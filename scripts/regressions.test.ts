import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";
import sharp from "sharp";
import { checkBuild, checkContent, localPath } from "./check-content";

function fixture() {
	mkdirSync("cache", { recursive: true });
	return mkdtempSync(path.resolve("cache/regression-"));
}

test("new-post keeps Chinese titles, nested paths, and rejects traversal and symlinks", () => {
	const root = fixture();
	try {
		mkdirSync(path.join(root, "src/content/posts"), { recursive: true });
		const script = path.resolve("scripts/new-post.js");
		const run = (title: string) =>
			spawnSync(process.execPath, [script, title], { cwd: root });
		assert.notEqual(
			spawnSync(process.execPath, [script], { cwd: root, input: "" }).status,
			0,
		);
		for (const title of [
			"../../../../outside",
			"/absolute",
			"../中文",
			"a/../b",
			"a\\..\\b",
			"!!!",
		]) {
			assert.notEqual(run(title).status, 0, title);
		}
		assert.equal(run("notes/文章标题").status, 0);
		const file = path.join(
			root,
			"src/content/posts/notes/wen-zhang-biao-ti/index.md",
		);
		assert.match(readFileSync(file, "utf8"), /title: "notes\/文章标题"/);
		assert.notEqual(run("notes/文章标题").status, 0);
		assert.equal(run("AI Agent 入门").status, 0);
		assert.ok(
			existsSync(path.join(root, "src/content/posts/ai-agent-ru-men/index.md")),
		);
		assert.equal(run("Hello, World!").status, 0);
		assert.ok(
			existsSync(path.join(root, "src/content/posts/hello-world/index.md")),
		);
		mkdirSync(path.join(root, "outside"));
		symlinkSync(
			path.join(root, "outside"),
			path.join(root, "src/content/posts/escape"),
		);
		assert.notEqual(run("escape/new-post").status, 0);
	} finally {
		rmSync(root, { recursive: true });
	}
});

test("content checks find missing Markdown/HTML images and stale/internal links, not code examples", () => {
	const root = fixture();
	try {
		const directory = path.join(root, "src/content/posts/example");
		mkdirSync(directory, { recursive: true });
		const file = path.join(directory, "index.md");
		const frontmatter =
			"---\ntitle: Example\ndescription: Example summary\n---\n";
		writeFileSync(
			file,
			`${frontmatter}\n![image](./missing.png)\n<img src="./missing-html.png">\n[old](https://pandavips.github.io/blogs/old.html)\n[bad](/posts/missing/)\n`,
		);
		assert.equal(checkContent(root).length, 4);
		writeFileSync(
			file,
			`${frontmatter}\n[valid](/posts/example/)\n\n\x60\x60\x60html\n<img src="./example.png">\n\x60\x60\x60\n`,
		);
		assert.deepEqual(checkContent(root), []);
		writeFileSync(
			file,
			frontmatter.replace(
				"description: Example summary",
				"series: Example\nseriesOrder: 0",
			),
		);
		assert.equal(checkContent(root).length, 2);
		assert.equal(localPath("/images/a%20b.png?v=2#x"), "/images/a b.png");
		assert.equal(localPath("https://example.com/image.png"), null);
		assert.ok(checkBuild(path.join(root, "missing-dist")).length > 0);
		const dist = path.join(root, "dist");
		mkdirSync(path.join(dist, "pagefind"), { recursive: true });
		for (const file of [
			"index.html",
			"404.html",
			"rss.xml",
			"atom.xml",
			"sitemap-index.xml",
			"pagefind/pagefind.js",
		]) {
			writeFileSync(path.join(dist, file), "");
		}
		writeFileSync(
			path.join(dist, "index.html"),
			'<html><img src="/missing.png"><a href="/404/">404</a></html>',
		);
		assert.equal(checkBuild(dist).length, 1);
		writeFileSync(path.join(dist, "missing.png"), "image");
		assert.deepEqual(checkBuild(dist), []);
	} finally {
		rmSync(root, { recursive: true });
	}
});

test("deploy stops on dirty worktrees, failed verification, and generated changes", () => {
	const root = fixture();
	try {
		const bin = path.join(root, "bin");
		mkdirSync(bin);
		mkdirSync(path.join(root, "dist"));
		writeFileSync(path.join(root, "dist/index.html"), "test");
		writeFileSync(path.join(root, "deploy.sh"), readFileSync("deploy.sh"));
		writeFileSync(
			path.join(bin, "git"),
			'#!/bin/sh\ncase "$*" in\n*status*) if [ -f "$TEST_ROOT/dirty" ]; then echo " M file"; fi;;\n*push*) echo push >> "$TEST_ROOT/pushed";;\nesac\n',
			{ mode: 0o755 },
		);
		writeFileSync(
			path.join(bin, "pnpm"),
			'#!/bin/sh\nif [ "$TEST_GENERATED" = 1 ]; then touch "$TEST_ROOT/dirty"; fi\nexit "$TEST_VERIFY_STATUS"\n',
			{ mode: 0o755 },
		);
		const run = (extra: Record<string, string> = {}) =>
			spawnSync("bash", ["deploy.sh"], {
				cwd: root,
				env: {
					...process.env,
					PATH: `${bin}:${process.env.PATH}`,
					TEST_ROOT: root,
					TEST_VERIFY_STATUS: "0",
					...extra,
				},
			});
		writeFileSync(path.join(root, "dirty"), "");
		assert.notEqual(run().status, 0);
		rmSync(path.join(root, "dirty"));
		assert.notEqual(run({ TEST_VERIFY_STATUS: "1" }).status, 0);
		assert.notEqual(run({ TEST_GENERATED: "1" }).status, 0);
		assert.throws(() => readFileSync(path.join(root, "pushed")));
		rmSync(path.join(root, "dirty"));
		assert.equal(run().status, 0);
		assert.equal(readFileSync(path.join(root, "pushed"), "utf8"), "push\n");
		assert.deepEqual(readdirSync(path.join(root, "cache")), []);
	} finally {
		rmSync(root, { recursive: true });
	}
});

test("legacy import copies images referenced by Markdown and HTML", () => {
	const root = fixture();
	try {
		const legacy = path.join(root, "legacy/2022");
		mkdirSync(path.join(legacy, "imgs"), { recursive: true });
		writeFileSync(path.join(legacy, "imgs/markdown.png"), "markdown-image");
		writeFileSync(path.join(legacy, "imgs/html.png"), "html-image");
		writeFileSync(
			path.join(legacy, "post.md"),
			'---\ntitle: example\ndate: 2022-01-01\n---\n![Markdown](./imgs/markdown.png)\n<img src="./imgs/html.png">\n',
		);
		const result = spawnSync(
			process.execPath,
			[path.resolve("scripts/import-legacy.mjs"), "2022"],
			{
				cwd: root,
				env: { ...process.env, LEGACY_BLOG: path.join(root, "legacy") },
				encoding: "utf8",
			},
		);
		assert.equal(result.status, 0, result.stderr);
		assert.match(
			readFileSync(
				path.join(root, "src/content/posts/example/index.md"),
				"utf8",
			),
			/!\[html\]\(\.\/imgs\/html\.png\)/,
		);
		assert.equal(
			readFileSync(
				path.join(root, "src/content/posts/example/imgs/markdown.png"),
				"utf8",
			),
			"markdown-image",
		);
		assert.equal(
			readFileSync(
				path.join(root, "src/content/posts/example/imgs/html.png"),
				"utf8",
			),
			"html-image",
		);
	} finally {
		rmSync(root, { recursive: true });
	}
});

test("search ignores old responses during debounce, on clear, and after unmount", async () => {
	const source = readFileSync(
		"src/components/pages/AdvancedSearch.svelte",
		"utf8",
	);
	const script = source
		.split('<script lang="ts">')[1]
		.split("</script>")[0]
		.replace(/^import .+;$/gm, "");
	const { code } = transformSync(
		`${script}\nglobalThis.harness = { input(value) { handleInput({ currentTarget: { value } }); }, get results() { return results; }, get loading() { return isSearching; } };`,
		{
			loader: "ts",
			format: "cjs",
			define: {
				"import.meta.env.PROD": "true",
				"import.meta.env.DEV": "false",
			},
		},
	);
	type Result = { url: string };
	const pending: Array<
		(value: { results: Array<{ data: () => Promise<Result> }> }) => void
	> = [];
	let timer: (() => Promise<void>) | undefined;
	let cleanup: (() => void) | undefined;
	const context = vm.createContext({
		module: { exports: {} },
		I18nKey: { search: "search" },
		i18n: (value: string) => value,
		formatUrl: (value: string) => value,
		URLSearchParams,
		console,
		document: { addEventListener() {}, removeEventListener() {} },
		window: {
			location: { search: "" },
			pagefind: {
				search: () => new Promise((resolve) => pending.push(resolve)),
			},
		},
		onMount: (callback: () => () => void) => {
			cleanup = callback();
		},
		setTimeout: (callback: () => Promise<void>) => {
			timer = callback;
			return 1;
		},
		clearTimeout: () => {
			timer = undefined;
		},
	});
	vm.runInContext(code, context);
	const harness = context.harness;
	const resolve = (index: number, url: string) =>
		pending[index]({ results: [{ data: async () => ({ url }) }] });
	const settle = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	};
	harness.input("old");
	timer?.();
	harness.input("new");
	resolve(0, "old");
	await settle();
	assert.equal(harness.results.length, 0);
	timer?.();
	resolve(1, "new");
	await settle();
	assert.equal(harness.results[0].url, "new");
	harness.input("pending");
	timer?.();
	harness.input("");
	resolve(2, "stale");
	await settle();
	assert.equal(harness.results.length, 0);
	assert.equal(harness.loading, false);
	harness.input("unmounted");
	timer?.();
	cleanup?.();
	resolve(3, "unmounted");
	await settle();
	assert.equal(harness.results.length, 0);
});

test("LQIP rebuild refreshes same-name images without changing normal cached entries", async () => {
	const root = fixture();
	try {
		mkdirSync(path.join(root, "src/constants"), { recursive: true });
		mkdirSync(path.join(root, "public"));
		const image = path.join(root, "public/image.png");
		const output = path.join(root, "src/constants/lqips.json");
		const create = (background: string) =>
			sharp({ create: { width: 2, height: 2, channels: 3, background } })
				.png()
				.toFile(image);
		const run = (...args: string[]) => {
			const result = spawnSync(
				process.execPath,
				["--import", "tsx", path.resolve("scripts/generate-lqips.ts"), ...args],
				{ cwd: root, encoding: "utf8" },
			);
			assert.equal(result.status, 0, result.stderr);
			return JSON.parse(readFileSync(output, "utf8"))["public:image.png"];
		};
		await create("red");
		writeFileSync(output, '{"public:image.png":"user-existing-value"}');
		assert.equal(run(), "user-existing-value");
		assert.equal(run("--force"), "ff0000ff0000ff0000");
		await create("blue");
		assert.equal(run("--force"), "0000ff0000ff0000ff");
	} finally {
		rmSync(root, { recursive: true });
	}
});
