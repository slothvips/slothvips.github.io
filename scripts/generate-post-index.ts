import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import matter from "gray-matter";

const root = process.cwd();
const postsDir = path.join(root, "src/content/posts");

function filesIn(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(directory, entry.name);
		return entry.isDirectory() ? filesIn(file) : [file];
	});
}

function formatDate(value: unknown): string {
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	return String(value ?? "").slice(0, 10);
}

const posts = filesIn(postsDir)
	.filter((file) => /\.mdx?$/.test(file))
	.map((file) => {
		const { data } = matter(readFileSync(file, "utf8"));
		return {
			title: String(data.title ?? ""),
			category: String(data.category ?? ""),
			published: formatDate(data.published),
			draft: data.draft === true,
			file: path.relative(root, file),
		};
	})
	.sort(
		(a, b) =>
			b.published.localeCompare(a.published) ||
			a.title.localeCompare(b.title, "zh"),
	);

const rows = posts.map((post) => {
	const title = post.title.replace(/\|/g, "\\|");
	const category = post.category.replace(/\|/g, "\\|") || "—";
	const date = post.draft ? `${post.published} · 草稿` : post.published;
	return `| ${title} | ${category} | ${date} | [${post.file}](${post.file}) |`;
});

const output = [
	"# 文章索引",
	"",
	`> 由 \`pnpm post-index\` 自动生成，共 ${posts.length} 篇。请勿手动编辑。`,
	"",
	"| 标题 | 分类 | 日期 | 文件 |",
	"|---|---|---|---|",
	...rows,
	"",
].join("\n");

writeFileSync(path.join(root, "POSTS.md"), output);
console.log(`POSTS.md 已更新，共 ${posts.length} 篇。`);
