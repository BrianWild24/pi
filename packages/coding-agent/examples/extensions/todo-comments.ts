/**
 * Todo Comments Extension
 *
 * Adds a /todos command that scans the working directory for TODO and FIXME
 * comments and shows them in a selector as `path:line [TAG] text`.
 *
 * Usage:
 * 1. pi --extension examples/extensions/todo-comments.ts
 * 2. Use /todos to list every TODO and FIXME comment
 * 3. Use /todos todo or /todos fixme to filter by tag
 *
 * Notes:
 * - examples/extensions/todo.ts also registers /todos (a todo-list tool). When both
 *   are loaded, the runner renames the commands to /todos:1 and /todos:2
 *   (src/core/extensions/runner.ts).
 * - Limitation: .gitignore is not read. Only node_modules, .git and dist are skipped.
 *   Files over 1 MB and files containing a NUL byte (binary) are skipped too.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type TodoTag = "TODO" | "FIXME";

interface TodoMatch {
	path: string;
	line: number;
	tag: TodoTag;
	text: string;
}

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist"]);
const MAX_FILE_BYTES = 1_000_000;
const MAX_RESULTS = 200;
const TAGS = ["todo", "fixme"];

const TODO_PATTERN = /\b(TODO|FIXME)\b[:(]?\s*(.*)$/;

export default function todoCommentsExtension(pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const filtered = TAGS.filter((t) => t.startsWith(prefix));
			return filtered.length > 0 ? filtered.map((t) => ({ value: t, label: t })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter && !TAGS.includes(filter)) {
				ctx.ui.notify(`Unknown argument "${args.trim()}". Use "todo" or "fixme".`, "error");
				return;
			}

			const tag = filter ? (filter.toUpperCase() as TodoTag) : undefined;
			const matches = scanTodos(ctx.cwd, tag);
			if (matches.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}

			const shown = matches.slice(0, MAX_RESULTS);
			const title =
				matches.length > shown.length
					? `TODO/FIXME comments (showing first ${shown.length} of ${matches.length})`
					: "TODO/FIXME comments";
			await ctx.ui.select(title, shown.map(formatMatch));
		},
	});
}

/** Scans root recursively and returns matches sorted by path, then line. */
function scanTodos(root: string, tag?: TodoTag): TodoMatch[] {
	const matches: TodoMatch[] = [];

	const visit = (dir: string) => {
		// The file system is a trust boundary: unreadable entries are skipped.
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (!SKIPPED_DIRECTORIES.has(entry.name)) visit(full);
			} else if (entry.isFile()) {
				scanFile(full);
			}
		}
	};

	const scanFile = (file: string) => {
		let content: Buffer;
		try {
			if (statSync(file).size > MAX_FILE_BYTES) return;
			content = readFileSync(file);
		} catch {
			return;
		}
		if (content.includes(0)) return;

		const path = relative(root, file).split(sep).join("/");
		const lines = content.toString("utf8").split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const found = TODO_PATTERN.exec(lines[i]);
			if (!found) continue;
			const foundTag = found[1] as TodoTag;
			if (tag && foundTag !== tag) continue;
			matches.push({ path, line: i + 1, tag: foundTag, text: found[2].trim() });
		}
	};

	visit(root);
	matches.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
	return matches;
}

/** Formats a match as `path:line [TAG] text`. */
function formatMatch(match: TodoMatch): string {
	return `${match.path}:${match.line} [${match.tag}] ${match.text}`.trimEnd();
}
