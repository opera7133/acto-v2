import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONTENT_DIR = path.resolve(__dirname, "../src/content/blog");

interface CliOptions {
	dryRun: boolean;
	date: string;
	contentDir: string;
}

function getTodayJst(): string {
	return new Intl.DateTimeFormat("sv-SE", {
		timeZone: "Asia/Tokyo",
	}).format(new Date());
}

function parseArgs(argv: string[]): CliOptions {
	let dryRun = false;
	let date = getTodayJst();
	let contentDir = DEFAULT_CONTENT_DIR;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--dry-run") {
			dryRun = true;
		} else if (arg === "--date" && argv[i + 1]) {
			date = argv[++i];
		} else if (arg === "--dir" && argv[i + 1]) {
			contentDir = path.resolve(argv[++i]);
		}
	}

	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
		throw new Error(`Invalid date format: "${date}". Expected YYYY-MM-DD.`);
	}

	return { dryRun, date, contentDir };
}

function walkMarkdownFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...walkMarkdownFiles(fullPath));
		} else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			results.push(fullPath);
		}
	}
	return results.sort();
}

export function processScheduledPost(
	content: string,
	todayJst: string,
): { updated: boolean; content: string; pubDate?: string } {
	const match = content.match(/^---(\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/);
	if (!match) {
		return { updated: false, content };
	}

	const [, openEol, frontmatter, closePart] = match;
	const lines = frontmatter.split(/\r?\n/);

	let isScheduled = false;
	let pubDate: string | undefined;

	for (const line of lines) {
		if (/^scheduled\s*:\s*true(?:\s*(?:#.*)?)$/.test(line)) {
			isScheduled = true;
		}
		const dateMatch = line.match(/^pubDate\s*:\s*['"]?(\d{4}-\d{2}-\d{2})/);
		if (dateMatch) {
			pubDate = dateMatch[1];
		}
	}

	if (!isScheduled || !pubDate || pubDate > todayJst) {
		return { updated: false, content };
	}

	const updatedLines = lines.map((line) => {
		if (/^scheduled\s*:\s*true(?:\s*(?:#.*)?)$/.test(line)) {
			return line.replace(/^(scheduled\s*:\s*)true/, "$1false");
		}
		if (/^draft\s*:\s*true(?:\s*(?:#.*)?)$/.test(line)) {
			return line.replace(/^(draft\s*:\s*)true/, "$1false");
		}
		return line;
	});

	const updatedFrontmatter = updatedLines.join(openEol);
	const body = content.slice(match[0].length);
	const updatedContent = `---${openEol}${updatedFrontmatter}${closePart}${body}`;

	return { updated: true, content: updatedContent, pubDate };
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	const files = walkMarkdownFiles(options.contentDir);
	const publishedFiles: string[] = [];

	console.log(
		`Checking ${files.length} posts against ${options.date} (JST)${options.dryRun ? " [dry-run]" : ""}...`,
	);

	for (const filePath of files) {
		const original = fs.readFileSync(filePath, "utf-8");
		const result = processScheduledPost(original, options.date);
		if (!result.updated) {
			continue;
		}

		const relPath = path.relative(process.cwd(), filePath);
		publishedFiles.push(relPath);

		if (options.dryRun) {
			console.log(`[dry-run] Would publish: ${relPath} (pubDate: ${result.pubDate})`);
		} else {
			fs.writeFileSync(filePath, result.content, "utf-8");
			console.log(`Published: ${relPath} (pubDate: ${result.pubDate})`);
		}
	}

	if (publishedFiles.length === 0) {
		console.log("No scheduled posts to publish.");
	} else {
		console.log(`Total: ${publishedFiles.length} post(s).`);
	}

	if (process.env.GITHUB_OUTPUT) {
		fs.appendFileSync(
			process.env.GITHUB_OUTPUT,
			`published_count=${publishedFiles.length}\n`,
			"utf-8",
		);
	}
}

if (import.meta.main) {
	main();
}
