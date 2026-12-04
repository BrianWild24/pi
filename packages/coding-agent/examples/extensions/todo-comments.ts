/**
 * Todo Comments Extension
 *
 * Adds a /todos command that scans the working directory for TODO and FIXME
 * comments and lists them in a selector.
 *
 * Note: this registers the same /todos command as todo.ts. Load only one of them.
 *
 * Usage:
 * 1. Copy this file to ~/.pi/agent/extensions/ or your project's .pi/extensions/
 * 2. Use /todos to list every TODO and FIXME
 * 3. Use /todos todo or /todos fixme to show only one kind
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type TodoKind = "TODO" | "FIXME";

export interface TodoComment {
	file: string;
	line: number;
	kind: TodoKind;
	text: string;
}

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);
const MAX_FILE_BYTES = 1024 * 1024;
const BINARY_SNIFF_BYTES = 8000;
const MARKER = /\b(TODO|FIXME)\b/;

/** Scans `root` recursively and returns TODO/FIXME lines, optionally limited to one kind, sorted by file and line. */
export async function scanTodoComments(root: string, kind?: TodoKind): Promise<TodoComment[]> {
	const results: TodoComment[] = [];
	await scanDirectory(root, root, kind, results);
	return results.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

async function scanDirectory(root: string, directory: string, kind: TodoKind | undefined, results: TodoComment[]) {
	const entries = await readdir(directory, { withFileTypes: true });
	for (const entry of entries) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) await scanDirectory(root, path, kind, results);
		} else if (entry.isFile()) {
			await scanFile(root, path, kind, results);
		}
	}
}

async function scanFile(root: string, path: string, kind: TodoKind | undefined, results: TodoComment[]) {
	if ((await stat(path)).size > MAX_FILE_BYTES) return;
	const buffer = await readFile(path);
	if (buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return;

	const file = relative(root, path).split("\\").join("/");
	const lines = buffer.toString("utf8").split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const match = MARKER.exec(lines[index]);
		if (!match) continue;
		const found = match[1] as TodoKind; // the regex only matches these two words
		if (kind === undefined || kind === found) {
			results.push({ file, line: index + 1, kind: found, text: lines[index].trim() });
		}
	}
}

/** Registers the /todos command. */
export default function todoCommentsExtension(pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the working directory",
		getArgumentCompletions: (prefix) => {
			const filtered = ["todo", "fixme"].filter((s) => s.startsWith(prefix));
			return filtered.length > 0 ? filtered.map((s) => ({ value: s, label: s })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter !== "" && filter !== "todo" && filter !== "fixme") {
				ctx.ui.notify("Usage: /todos [todo|fixme]", "warning");
				return;
			}

			const kind = filter === "" ? undefined : (filter.toUpperCase() as TodoKind);
			const comments = await scanTodoComments(ctx.cwd, kind);
			if (comments.length === 0) {
				ctx.ui.notify(kind ? `No ${kind} comments found` : "No TODO or FIXME comments found", "info");
				return;
			}

			const items = comments.map((c) => `${c.file}:${c.line} [${c.kind}] ${c.text.slice(0, 100)}`);
			await ctx.ui.select(`TODO comments (${comments.length})`, items);
		},
	});
}
