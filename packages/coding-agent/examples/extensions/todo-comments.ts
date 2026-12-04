/**
 * Todo Comments Extension
 *
 * Adds a /todo-comments command that lists TODO and FIXME comments found in
 * the files under the current working directory.
 *
 * This is not the same as /todos in todo.ts, which lists items of the agent's
 * todo tool, not comments in source files.
 *
 * Usage:
 * 1. Copy this file to ~/.pi/agent/extensions/ or your project's .pi/extensions/
 * 2. Use /todo-comments to list all TODO and FIXME comments
 * 3. Use /todo-comments todo or /todo-comments fixme to show only one kind
 */

import { type Dirent, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type TodoKind = "TODO" | "FIXME";

export interface TodoComment {
	/** Path relative to the scanned root, with "/" separators */
	file: string;
	/** 1-based line number */
	line: number;
	kind: TodoKind;
	/** Text after the marker, trimmed (may be empty) */
	text: string;
}

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);
const MAX_FILE_BYTES = 1024 * 1024;
const BINARY_SNIFF_BYTES = 8000;
const MAX_LISTED_ITEMS = 200;
const MARKER_PATTERN = /\b(TODO|FIXME)\b[:(]?\s*(.*)/;
const FILTERS = ["todo", "fixme"];

/** Scans text files under root and returns TODO/FIXME comments sorted by file, then line. */
export function scanTodoComments(root: string): TodoComment[] {
	const results: TodoComment[] = [];
	walk(root, root, results);
	return results.sort((a, b) => {
		if (a.file !== b.file) {
			return a.file < b.file ? -1 : 1;
		}
		return a.line - b.line;
	});
}

function walk(root: string, directory: string, results: TodoComment[]): void {
	let entries: Dirent[];
	try {
		entries = readdirSync(directory, { withFileTypes: true });
	} catch {
		// Unreadable directory (permissions, removed while scanning): skip it.
		return;
	}
	for (const entry of entries) {
		const fullPath = join(directory, entry.name);
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) {
				walk(root, fullPath, results);
			}
		} else if (entry.isFile()) {
			scanFile(root, fullPath, results);
		}
	}
}

function scanFile(root: string, fullPath: string, results: TodoComment[]): void {
	let content: Buffer;
	try {
		if (statSync(fullPath).size > MAX_FILE_BYTES) {
			return;
		}
		content = readFileSync(fullPath);
	} catch {
		// Unreadable file: skip it.
		return;
	}
	// A NUL byte near the start is the usual sign of a binary file.
	if (content.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
		return;
	}

	const file = relative(root, fullPath).split(sep).join("/");
	const lines = content.toString("utf-8").split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const match = MARKER_PATTERN.exec(lines[index]);
		if (match) {
			results.push({ file, line: index + 1, kind: match[1] as TodoKind, text: match[2].trim() });
		}
	}
}

function formatItem(comment: TodoComment): string {
	return `${comment.file}:${comment.line} ${comment.kind} ${comment.text}`.trimEnd();
}

export default function todoCommentsExtension(pi: ExtensionAPI) {
	pi.registerCommand("todo-comments", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const filtered = FILTERS.filter((f) => f.startsWith(prefix));
			return filtered.length > 0 ? filtered.map((f) => ({ value: f, label: f })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter && !FILTERS.includes(filter)) {
				ctx.ui.notify(`Unknown filter "${filter}". Use todo or fixme.`, "warning");
				return;
			}

			const comments = scanTodoComments(ctx.cwd).filter((c) => !filter || c.kind.toLowerCase() === filter);
			if (comments.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}

			// ctx.ui.select needs dialog-capable UI (TUI and RPC). Other modes only get a summary.
			if (!ctx.hasUI) {
				ctx.ui.notify(`${comments.length} TODO/FIXME comments found`, "info");
				return;
			}

			const items = comments.slice(0, MAX_LISTED_ITEMS).map(formatItem);
			const title =
				comments.length > items.length
					? `TODO/FIXME comments (showing first ${items.length} of ${comments.length})`
					: "TODO/FIXME comments";
			await ctx.ui.select(title, items);
		},
	});
}
