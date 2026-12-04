/**
 * TODO Comments Extension - Lists TODO and FIXME comments in the repository
 *
 * Adds a `/todos` command that scans files under the working directory (or a
 * sub-path) and reports each match as `path:line TAG text`.
 *
 * Usage:
 *   pi -e examples/extensions/todo-comments.ts
 *   /todos [path]
 *
 * The scan skips `.git`, `node_modules`, `dist` and `build`, symlinks, files
 * over 1 MB and files that contain NUL bytes. The report is capped at 200
 * entries; the number of omitted entries is shown.
 *
 * Name clash: `todo.ts` in this directory also registers `/todos` (it shows the
 * todo list managed by its `todo` tool). If both extensions are loaded, the
 * runner renames the duplicates to `/todos:1` and `/todos:2`. Load only one of
 * them if you want the plain `/todos` name.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface TodoEntry {
	file: string;
	line: number;
	tag: string;
	text: string;
}

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build"]);
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_ENTRIES = 200;
const TODO_PATTERN = /\b(TODO|FIXME)\b[:(]?\s*(.*)/;

export default function (pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (args, ctx) => {
			const target = path.resolve(ctx.cwd, args.trim());
			if (!fs.existsSync(target)) {
				ctx.ui.notify(`Path not found: ${args.trim()}`, "error");
				return;
			}

			const entries: TodoEntry[] = [];
			scanPath(target, ctx.cwd, entries);
			entries.sort(compareEntries);

			if (entries.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			ctx.ui.notify(formatReport(entries), "info");
		},
	});
}

function scanPath(target: string, cwd: string, entries: TodoEntry[]): void {
	const stat = fs.lstatSync(target);
	if (stat.isSymbolicLink()) {
		return;
	}
	if (stat.isDirectory()) {
		for (const child of fs.readdirSync(target)) {
			if (!SKIPPED_DIRECTORIES.has(child)) {
				scanPath(path.join(target, child), cwd, entries);
			}
		}
		return;
	}
	if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
		scanFile(target, cwd, entries);
	}
}

function scanFile(file: string, cwd: string, entries: TodoEntry[]): void {
	let content: Buffer;
	try {
		content = fs.readFileSync(file);
	} catch {
		// Unreadable files (permissions, races with deletion) are skipped.
		return;
	}
	if (content.includes(0)) {
		return;
	}

	const relativePath = path.relative(cwd, file);
	const lines = content.toString("utf8").split(/\r?\n/);
	for (let index = 0; index < lines.length; index++) {
		const match = TODO_PATTERN.exec(lines[index]);
		if (match) {
			entries.push({ file: relativePath, line: index + 1, tag: match[1], text: match[2].trim() });
		}
	}
}

function compareEntries(a: TodoEntry, b: TodoEntry): number {
	if (a.file !== b.file) {
		return a.file < b.file ? -1 : 1;
	}
	return a.line - b.line;
}

function formatReport(entries: TodoEntry[]): string {
	const shown = entries.slice(0, MAX_ENTRIES);
	const omitted = entries.length - shown.length;
	const noun = entries.length === 1 ? "comment" : "comments";
	const lines = [`Found ${entries.length} TODO or FIXME ${noun}:`];
	for (const entry of shown) {
		lines.push(`${entry.file}:${entry.line} ${entry.tag} ${entry.text}`.trimEnd());
	}
	if (omitted > 0) {
		lines.push(`... ${omitted} more omitted`);
	}
	return lines.join("\n");
}
