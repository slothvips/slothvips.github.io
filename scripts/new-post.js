/* This is a script to create a new post markdown file with front-matter */

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pinyin } from "pinyin-pro";

function getDate() {
	const today = new Date();
	const year = today.getFullYear();
	const month = String(today.getMonth() + 1).padStart(2, "0");
	const day = String(today.getDate()).padStart(2, "0");

	return `${year}-${month}-${day}`;
}

let args = process.argv.slice(2);

// 不带参数时在终端里直接问标题，管道/CI 里仍然报错退出
if (args.length === 0 && process.stdin.isTTY) {
	const readline = await import("node:readline/promises");
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	try {
		args = [(await rl.question("文章标题: ")).trim()];
	} catch {
		// Ctrl+D 取消，下面按缺少标题处理
	} finally {
		rl.close();
	}
}

if (args.length === 0 || !args.join("").trim()) {
	console.error(`Error: No title argument provided
Usage: pnpm new-post "文章标题"`);
	process.exit(1); // Terminate the script and return error code 1
}

// 标题保持原样（允许中文和空格），目录名转成拼音
const title = args.join(" ").replace(/\.(md|mdx)$/i, "");

if (
	path.isAbsolute(title) ||
	title.includes("\\") ||
	title.split("/").some((part) => part === "." || part === "..")
) {
	console.error(
		"Error: Title must not contain absolute or parent directory paths",
	);
	process.exit(1);
}

// 汉字转拼音，其余字符按非字母数字切分成连字符
const slug = title
	.split("/")
	.map((segment) =>
		segment
			.replace(
				/[一-鿿]/g,
				(ch) => ` ${pinyin(ch, { toneType: "none", type: "array" })[0]} `,
			)
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, ""),
	)
	.filter(Boolean)
	.join("/");

if (!slug || !/[a-z0-9]/i.test(slug)) {
	console.error(
		"Error: Title must contain at least one letter, number or Chinese character",
	);
	process.exit(1);
}

const targetDir = path.resolve("src/content/posts");
const postDir = path.resolve(targetDir, slug);
const fullPath = path.join(postDir, "index.md");

if (!postDir.startsWith(`${targetDir}${path.sep}`)) {
	console.error("Error: Post directory must stay inside src/content/posts");
	process.exit(1);
}

// 已有子目录可能是符号链接，不能只检查字符串路径。
let ancestor = postDir;
while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
const realRoot = fs.realpathSync(targetDir);
const realAncestor = fs.realpathSync(ancestor);
if (
	realAncestor !== realRoot &&
	!realAncestor.startsWith(`${realRoot}${path.sep}`)
) {
	console.error("Error: Post directory resolves outside src/content/posts");
	process.exit(1);
}

if (fs.existsSync(fullPath)) {
	console.error(`Error: File ${fullPath} already exists `);
	process.exit(1);
}

fs.mkdirSync(postDir, { recursive: true });

const placeholderDescription = title.split("/").pop().trim();

const content = `---
title: ${JSON.stringify(title)}
published: ${getDate()}
description: ${JSON.stringify(placeholderDescription)}
image: ''
tags: []
category: ''
draft: false
lang: ''
---
`;

fs.writeFileSync(fullPath, content, { flag: "wx" });

console.log(`Post ${fullPath} created`);
console.log("记得把 frontmatter 的 description 改成真正的一句话摘要");
execSync("npx tsx scripts/generate-post-index.ts", { stdio: "inherit" });
