// Scans a directory tree for TODO and FIXME comments for the built-in /todos extension.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface TodoComment {
	kind: "TODO" | "FIXME";
	/** Path relative to the scanned root, with `/` separators. */
	file: string;
	/** 1-based line number. */
	line: number;
	/** Text after the marker, its `(owner)` and its `:`, trimmed. */
	text: string;
}

export interface FindTodoCommentsOptions {
	/** Files larger than this many bytes are skipped. Defaults to 1,000,000. */
	maxFileSize?: number;
}

const DEFAULT_MAX_FILE_SIZE = 1_000_000;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);
const TODO_PATTERN = /\b(TODO|FIXME)\b(?:\([^)]*\))?:?/;

/** Find TODO and FIXME comments under `root`, sorted by file then line. Skips .git, node_modules, dist, symlinks, large files and binary files. */
export function findTodoComments(root: string, options: FindTodoCommentsOptions = {}): TodoComment[] {
	const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
	const results: TodoComment[] = [];
	const pending = [root];

	for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
		for (const entry of readDirectory(directory)) {
			const path = join(directory, entry.name);
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) {
				if (!SKIPPED_DIRECTORIES.has(entry.name)) pending.push(path);
			} else if (entry.isFile()) {
				const file = relative(root, path).split(sep).join("/");
				results.push(...scanFile(path, file, maxFileSize));
			}
		}
	}

	return results.sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
}

// Unreadable directories (permissions, races with deletion) are skipped instead of failing the scan.
function readDirectory(directory: string) {
	try {
		return readdirSync(directory, { withFileTypes: true });
	} catch {
		return [];
	}
}

function scanFile(path: string, file: string, maxFileSize: number): TodoComment[] {
	let content: Buffer;
	try {
		if (statSync(path).size > maxFileSize) return [];
		content = readFileSync(path);
	} catch {
		return [];
	}
	if (content.includes(0)) return [];

	const comments: TodoComment[] = [];
	const lines = content.toString("utf8").split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		const match = TODO_PATTERN.exec(line);
		if (!match) continue;
		const kind = match[1] === "FIXME" ? "FIXME" : "TODO";
		comments.push({ kind, file, line: index + 1, text: line.slice(match.index + match[0].length).trim() });
	}
	return comments;
}

function compareText(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}
