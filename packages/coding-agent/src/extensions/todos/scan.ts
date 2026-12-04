// Finds TODO and FIXME comments in the files of a project directory.

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { execCommand } from "../../core/exec.ts";

export interface TodoMatch {
	/** Path relative to the scanned root, with `/` separators. */
	file: string;
	/** 1-based line number. */
	line: number;
	kind: "TODO" | "FIXME";
	/** Comment text after the keyword, trimmed and shortened to `MAX_TEXT_LENGTH`. */
	text: string;
}

/** Most matches `scanTodos` returns; a result of exactly this length may be incomplete. */
export const MAX_TODO_MATCHES = 500;

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LINE_LENGTH = 1000;
const MAX_TEXT_LENGTH = 200;
const BINARY_SNIFF_BYTES = 8000;
const GIT_LIST_TIMEOUT_MS = 10_000;
const IGNORED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);

// A comment marker, then the first whole-word keyword after it, then the rest of the line.
const TODO_PATTERN = /(?:\/\/|\/\*|<!--|#|--|^\s*\*|^\s*;).*?\b(TODO|FIXME)\b:?\s*(.*)$/;

/** Scans the files under `root` for TODO and FIXME comments, sorted by file then line and capped at `MAX_TODO_MATCHES`. */
export async function scanTodos(root: string): Promise<TodoMatch[]> {
	const files = (await listWithGit(root)) ?? (await listByWalking(root));
	const matches: TodoMatch[] = [];
	for (const file of files.filter((path) => !isIgnored(path)).sort(compareText)) {
		const content = await readTextFile(join(root, file));
		if (content === undefined) continue;
		for (const match of findInContent(file, content)) {
			matches.push(match);
			if (matches.length >= MAX_TODO_MATCHES) return matches;
		}
	}
	return matches;
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function isIgnored(path: string): boolean {
	return path.split("/").some((segment) => IGNORED_DIRECTORIES.has(segment));
}

// Lists tracked and untracked files that git does not ignore, or undefined outside a git repository.
async function listWithGit(root: string): Promise<string[] | undefined> {
	const result = await execCommand("git", ["ls-files", "-co", "--exclude-standard", "-z"], root, {
		timeout: GIT_LIST_TIMEOUT_MS,
	});
	if (result.code !== 0) return undefined;
	return result.stdout.split("\0").filter((path) => path !== "");
}

async function listByWalking(root: string, prefix = ""): Promise<string[]> {
	const entries = await readdir(join(root, prefix), { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		if (entry.isDirectory()) {
			if (!IGNORED_DIRECTORIES.has(entry.name))
				files.push(...(await listByWalking(root, `${prefix}${entry.name}/`)));
		} else if (entry.isFile()) {
			files.push(`${prefix}${entry.name}`);
		}
	}
	return files;
}

// Returns undefined for files that are unreadable, too large or binary (a NUL byte near the start).
async function readTextFile(path: string): Promise<string | undefined> {
	try {
		if ((await stat(path)).size > MAX_FILE_BYTES) return undefined;
		const buffer = await readFile(path);
		return buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0) ? undefined : buffer.toString("utf8");
	} catch {
		// Listed files can vanish, or be directories or broken links, between listing and reading.
		return undefined;
	}
}

function findInContent(file: string, content: string): TodoMatch[] {
	const matches: TodoMatch[] = [];
	const lines = content.split("\n");
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] ?? "";
		if (line.length > MAX_LINE_LENGTH || !(line.includes("TODO") || line.includes("FIXME"))) continue;
		const found = TODO_PATTERN.exec(line);
		if (!found) continue;
		const text = (found[2] ?? "")
			.replace(/\s*(\*\/|-->)\s*$/, "")
			.trim()
			.slice(0, MAX_TEXT_LENGTH);
		matches.push({ file, line: index + 1, kind: found[1] === "FIXME" ? "FIXME" : "TODO", text });
	}
	return matches;
}
