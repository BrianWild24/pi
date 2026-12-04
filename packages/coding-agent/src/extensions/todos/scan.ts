// Finds TODO and FIXME comments in the files under a directory.

import { readdir, readFile, stat } from "node:fs/promises";
import type { ExecOptions, ExecResult } from "../../core/exec.ts";

export interface TodoHit {
	/** Path relative to the scanned directory, with `/` separators. */
	file: string;
	/** 1-based line number. */
	line: number;
	kind: "TODO" | "FIXME";
	/** Comment text after the keyword, trimmed. */
	text: string;
}

export interface TodoScan {
	/** Hits sorted by file, then line. */
	hits: TodoHit[];
	/** The scan stopped at `maxHits` or skipped a file over `maxFileBytes`, so `hits` may be incomplete. */
	truncated: boolean;
}

export interface ScanTodosOptions {
	/** Stop after this many hits. Default: 500. */
	maxHits?: number;
	/** Skip files larger than this. Default: 1 MiB. */
	maxFileBytes?: number;
	/** When given and `cwd` is a git repository, `git ls-files` selects the files instead of walking the directory. */
	exec?: (command: string, args: string[], options?: ExecOptions) => Promise<ExecResult>;
}

const DEFAULT_MAX_HITS = 500;
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);

// A comment marker, then anything, then the keyword. Text before the first marker is code and never matches.
const COMMENT_HIT = /(?:\/\/|\/\*|<!--|#|--|^\s*\*).*?\b(TODO|FIXME)\b(.*)$/;

/** Scans `cwd` for TODO and FIXME comments, skipping `.git`, `node_modules`, `dist` and binary files. */
export async function scanTodos(cwd: string, options: ScanTodosOptions = {}): Promise<TodoScan> {
	const maxHits = options.maxHits ?? DEFAULT_MAX_HITS;
	const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
	const files = (await listGitFiles(cwd, options.exec)) ?? (await walkFiles(cwd, ""));
	files.sort(compareBytes);

	const hits: TodoHit[] = [];
	let truncated = false;
	for (const file of files) {
		if (hits.length >= maxHits) {
			truncated = true;
			break;
		}
		const content = await readTextFile(`${cwd}/${file}`, maxFileBytes);
		if (content === "too-large") {
			truncated = true;
			continue;
		}
		if (content === undefined) continue;
		for (const hit of findHits(file, content)) {
			if (hits.length >= maxHits) {
				truncated = true;
				break;
			}
			hits.push(hit);
		}
	}
	// Files are scanned in order and lines top to bottom, so the hits are already sorted.
	return { hits, truncated };
}

async function listGitFiles(cwd: string, exec: ScanTodosOptions["exec"]): Promise<string[] | undefined> {
	if (!exec) return undefined;
	const result = await exec("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd });
	if (result.code !== 0 || result.truncated) return undefined;
	return result.stdout
		.split("\0")
		.filter((file) => file !== "" && !file.split("/").some((part) => SKIPPED_DIRECTORIES.has(part)));
}

async function walkFiles(root: string, directory: string): Promise<string[]> {
	const entries = await readdir(directory === "" ? root : `${root}/${directory}`, { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		const path = directory === "" ? entry.name : `${directory}/${entry.name}`;
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) files.push(...(await walkFiles(root, path)));
		} else if (entry.isFile()) {
			files.push(path);
		}
	}
	return files;
}

/** The file's text, "too-large" over the size limit, or undefined for binary and unreadable files. */
async function readTextFile(path: string, maxBytes: number): Promise<string | "too-large" | undefined> {
	try {
		if ((await stat(path)).size > maxBytes) return "too-large";
		const buffer = await readFile(path);
		if (buffer.subarray(0, BINARY_PROBE_BYTES).includes(0)) return undefined;
		return buffer.toString("utf8");
	} catch {
		// A file listed by git can be deleted or unreadable; the scan skips it.
		return undefined;
	}
}

function findHits(file: string, content: string): TodoHit[] {
	const hits: TodoHit[] = [];
	const lines = content.split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const match = COMMENT_HIT.exec(lines[index] ?? "");
		if (!match) continue;
		const kind = match[1] === "TODO" ? "TODO" : "FIXME";
		const text = (match[2] ?? "")
			.replace(/\s*(\*\/|-->)\s*$/, "")
			.replace(/^[\s:-]+/, "")
			.trim();
		hits.push({ file, line: index + 1, kind, text });
	}
	return hits;
}

function compareBytes(a: string, b: string): number {
	if (a < b) return -1;
	return a > b ? 1 : 0;
}
