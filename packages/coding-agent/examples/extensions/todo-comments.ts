/**
 * TODO/FIXME Comment Scanner Example
 *
 * Shows pi.exec() with a command that reports through exit codes, and a slash
 * command that works in every mode (TUI, print, RPC) because it only uses
 * ctx.ui.notify(). The scan uses `git grep`, so it respects .gitignore and
 * skips binary files.
 *
 * Usage: /todos [pattern] - list TODO and FIXME comments in the repository.
 * The optional pattern keeps only matches whose file path or text contains it
 * (case-insensitive).
 *
 * Note: this registers the command name "todos", which todo.ts also registers
 * (its session todo list). If both extensions are loaded, pi does not reject
 * the duplicate: it gives each command a numbered invocation name, so they run
 * as /todos:1 and /todos:2 in load order (see resolveRegisteredCommands() in
 * src/core/extensions/runner.ts). Load only one of them if you want plain /todos.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface TodoComment {
	file: string;
	line: number;
	kind: "TODO" | "FIXME";
	text: string;
}

const DEFAULT_LIMIT = 50;

// `git grep -n` prints `path:line:text`; the lazy path group stops at the first `:<digits>:`.
const GREP_LINE = /^(.+?):(\d+):(.*)$/;
const KIND = /\b(TODO|FIXME)\b/;

/** Parses `git grep -n` output into TODO/FIXME entries, skipping lines that do not match. */
export function parseTodoMatches(stdout: string): TodoComment[] {
	const items: TodoComment[] = [];
	for (const rawLine of stdout.split("\n")) {
		const line = rawLine.replace(/\r$/, "");
		const location = GREP_LINE.exec(line);
		if (!location) continue;
		const kind = KIND.exec(location[3]);
		if (!kind) continue;
		items.push({
			file: location[1],
			line: Number(location[2]),
			kind: kind[1] as TodoComment["kind"], // the KIND regex only captures these two names
			text: location[3].trim(),
		});
	}
	return items;
}

/** Formats entries grouped by file as `file:line KIND text`, showing at most `limit` and ending with "... N more". */
export function formatTodoComments(items: TodoComment[], limit: number): string {
	const byFile = new Map<string, TodoComment[]>();
	for (const item of items) {
		const group = byFile.get(item.file);
		if (group) group.push(item);
		else byFile.set(item.file, [item]);
	}

	const lines: string[] = [];
	for (const group of byFile.values()) {
		for (const item of group) {
			lines.push(`${item.file}:${item.line} ${item.kind} ${item.text}`);
		}
	}

	const shown = lines.slice(0, limit);
	if (lines.length > limit) {
		shown.push(`... ${lines.length - limit} more`);
	}
	return shown.join("\n");
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (args, ctx) => {
			const result = await pi.exec("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"], { cwd: ctx.cwd });

			// git grep exits 1 when nothing matched
			if (result.code === 1 && result.stdout.trim() === "") {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			if (result.code !== 0) {
				const reason = result.stderr.trim() || `git grep exited with code ${result.code}`;
				ctx.ui.notify(reason, "error");
				return;
			}

			const filter = args.trim().toLowerCase();
			const items = parseTodoMatches(result.stdout).filter(
				(item) => !filter || item.file.toLowerCase().includes(filter) || item.text.toLowerCase().includes(filter),
			);
			if (items.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			ctx.ui.notify(formatTodoComments(items, DEFAULT_LIMIT), "info");
		},
	});
}
