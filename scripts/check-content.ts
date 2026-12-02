import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import matter from "gray-matter";
import { fromHtml } from "hast-util-from-html";
import { marked } from "marked";
import { visit } from "unist-util-visit";
import { resolveSiteRoot } from "./site-root";

function filesIn(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(directory, entry.name);
		return entry.isDirectory() ? filesIn(file) : [file];
	});
}

export function localPath(value: string): string | null {
	if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(value)) return null;
	return decodeURIComponent(value.split(/[?#]/)[0]);
}

export function checkContent(root = "."): string[] {
	const errors: string[] = [];
	const postsDir = path.resolve(root, "src/content/posts");
	const posts = filesIn(postsDir)
		.filter((file) => /\.mdx?$/.test(file))
		.map((file) => ({ file, ...matter(readFileSync(file, "utf8")) }));
	const publishedSlugs = new Set(
		posts
			.filter((post) => !post.data.draft)
			.map((post) =>
				path.relative(postsDir, post.file).replace(/(?:\/index)?\.mdx?$/, ""),
			),
	);
	const seriesOrders = new Set<string>();
	for (const post of posts) {
		if (post.data.draft) continue;
		const fail = (message: string) => errors.push(`${post.file}: ${message}`);
		if (!post.data.description?.trim()) fail("缺少文章摘要 description");
		if (post.data.series) {
			const key = `${post.data.series.trim()}:${post.data.seriesOrder}`;
			if (
				!Number.isInteger(post.data.seriesOrder) ||
				post.data.seriesOrder < 1
			) {
				fail("系列文章必须有正整数 seriesOrder");
			} else if (seriesOrders.has(key)) {
				fail(`重复的系列顺序 ${key}`);
			}
			seriesOrders.add(key);
		}
		const check = (value: string, image: boolean) => {
			if (/^https?:\/\/pandavips\.github\.io(?:\/|$)/i.test(value)) {
				fail(`旧博客链接需要迁移：${value}`);
			}
			const local = localPath(value);
			if (local === null) return;
			if (image) {
				const file = local.startsWith("/")
					? path.join(root, "public", local)
					: path.resolve(path.dirname(post.file), local);
				if (!existsSync(file)) fail(`图片不存在：${value}`);
			} else if (local.startsWith("/posts/")) {
				const slug = local.slice(7).replace(/\/$/, "");
				if (!publishedSlugs.has(slug)) fail(`文章链接不存在：${value}`);
			}
		};
		if (post.data.image && post.data.image !== "api")
			check(post.data.image, true);
		marked.walkTokens(marked.lexer(post.content), (token) => {
			if (token.type === "image" || token.type === "link") {
				check(token.href, token.type === "image");
			} else if (token.type === "html") {
				visit(fromHtml(token.text, { fragment: true }), "element", (node) => {
					if (
						node.tagName === "img" &&
						typeof node.properties.src === "string"
					) {
						check(node.properties.src, true);
					}
					if (
						node.tagName === "a" &&
						typeof node.properties.href === "string"
					) {
						check(node.properties.href, false);
					}
				});
			}
		});
	}
	return errors;
}

export function checkBuild(root: string = resolveSiteRoot()): string[] {
	const errors: string[] = [];
	for (const required of [
		"index.html",
		"404.html",
		"rss.xml",
		"atom.xml",
		"sitemap-index.xml",
		"pagefind/pagefind.js",
	]) {
		if (!existsSync(path.join(root, required)))
			errors.push(`缺少构建产物：${required}`);
	}
	if (!existsSync(root)) return errors;
	for (const file of filesIn(root).filter((file) => file.endsWith(".html"))) {
		visit(fromHtml(readFileSync(file, "utf8")), "element", (node) => {
			for (const attribute of ["src", "href"]) {
				const value = node.properties[attribute];
				if (typeof value !== "string") continue;
				const local = localPath(value);
				if (local === null) continue;
				const target = local.startsWith("/")
					? path.join(root, local)
					: path.resolve(path.dirname(file), local);
				if (
					!existsSync(target) &&
					!existsSync(path.join(target, "index.html")) &&
					!existsSync(`${target.replace(/\/$/, "")}.html`)
				)
					errors.push(`${file}: ${attribute} 指向不存在的产物 ${value}`);
			}
		});
	}
	return [...new Set(errors)];
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const errors = process.argv.includes("--built")
		? checkBuild()
		: checkContent();
	for (const error of errors) console.error(error);
	if (errors.length) process.exitCode = 1;
	else console.log("内容与链接检查通过。");
}
