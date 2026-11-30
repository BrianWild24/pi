// Scans a directory tree for TODO and FIXME comments.

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export type TodoMatch = { file: string; line: number; tag: "TODO" | "FIXME"; text: string };

const SKIPPED_DIRECTORIES = new Set([
	".git",
	"node_modules",
	"dist",
	"build",
	"out",
	"coverage",
	".next",
	".turbo",
	".cache",
	"target",
]);

// Larger files are almost always generated or data files, and reading them would slow the scan.
const MAX_FILE_BYTES = 1024 * 1024;

const TAG_PATTERN = /\b(TODO|FIXME)\b(?:\([^)]*\))?:?\s*(.*)$/;

/** Find TODO and FIXME comments under `root`, with paths relative to it, sorted by file then line. */
export async function scanTodoComments(root: string): Promise<TodoMatch[]> {
	const matches: TodoMatch[] = [];
	await scanDirectory(root, "", matches);
	return matches.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

async function scanDirectory(root: string, relativeDir: string, matches: TodoMatch[]): Promise<void> {
	// Unreadable directories are skipped: the scan is best effort over the user's file system.
	const entries = await readdir(join(root, relativeDir), { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		const relativePath = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) await scanDirectory(root, relativePath, matches);
		} else if (entry.isFile()) {
			await scanFile(root, relativePath, matches);
		}
	}
}

async function scanFile(root: string, relativePath: string, matches: TodoMatch[]): Promise<void> {
	const absolutePath = join(root, relativePath);
	const content = await stat(absolutePath)
		.then((info) => (info.size > MAX_FILE_BYTES ? undefined : readFile(absolutePath)))
		.catch(() => undefined);
	if (content === undefined || content.includes(0)) return;

	const lines = content.toString("utf8").split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const found = TAG_PATTERN.exec(lines[index]);
		if (found) {
			matches.push({
				file: relativePath,
				line: index + 1,
				tag: found[1] as TodoMatch["tag"],
				text: found[2].trim(),
			});
		}
	}
}
