/**
 * TODO Comments Extension
 *
 * Provides a /todos command that lists TODO and FIXME comments in the
 * repository. It scans with `git grep`, so .gitignore is respected and binary
 * files are skipped. The current directory must be inside a git repository.
 *
 * Usage:
 * 1. Copy this file to ~/.pi/agent/extensions/ or your project's .pi/extensions/
 * 2. Use /todos to list the comments
 *    - With a UI, pick from the list (file:line KIND text)
 *    - Without a UI, a summary of the first entries is printed as a notification
 *
 * Name collision: todo.ts also registers /todos (it shows the in-session todo
 * list). Pi does not fail or shadow either command when two extensions register
 * the same name (see resolveRegisteredCommands() in
 * src/core/extensions/runner.ts). Both stay available under numeric suffixes
 * assigned in load order, /todos:1 and /todos:2, and neither is reachable as
 * plain /todos. To keep /todos, load only one of the two extensions.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface TodoMatch {
	file: string;
	line: number;
	kind: "TODO" | "FIXME";
	text: string;
}

/** Maximum number of entries shown in the list or the notification. */
const MAX_DISPLAYED = 20;

const KIND_PATTERN = /\b(TODO|FIXME)\b/;

/** Parses `git grep -n` output (`file:line:text`) into sorted TODO/FIXME matches. */
export function parseTodoMatches(stdout: string): TodoMatch[] {
	const matches: TodoMatch[] = [];

	for (const row of stdout.split("\n")) {
		if (row.trim() === "") continue;

		// Split on the first two colons only: the comment text can contain colons.
		const fileEnd = row.indexOf(":");
		const lineEnd = row.indexOf(":", fileEnd + 1);
		if (fileEnd < 0 || lineEnd < 0) continue;

		const line = Number(row.slice(fileEnd + 1, lineEnd));
		const text = row.slice(lineEnd + 1).trim();
		const kind = KIND_PATTERN.exec(text)?.[1];
		if (!Number.isInteger(line) || (kind !== "TODO" && kind !== "FIXME")) continue;

		matches.push({ file: row.slice(0, fileEnd), line, kind, text });
	}

	return matches.sort((a, b) => {
		if (a.file !== b.file) return a.file < b.file ? -1 : 1;
		return a.line - b.line;
	});
}

function formatMatch(match: TodoMatch): string {
	return `${match.file}:${match.line} ${match.kind} ${match.text}`;
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (_args, ctx) => {
			const { stdout, code } = await pi.exec("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"]);

			// git grep exits 1 when nothing matched; other non-zero codes are real failures.
			if (code !== 0 && !(code === 1 && stdout.trim() === "")) {
				ctx.ui.notify(`Not a git repository or git grep failed (exit code ${code})`, "warning");
				return;
			}

			const matches = parseTodoMatches(stdout);
			if (matches.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}

			const shown = matches.slice(0, MAX_DISPLAYED).map(formatMatch);
			const omitted = matches.length - shown.length;

			if (ctx.hasUI) {
				const title = omitted > 0 ? `TODO/FIXME comments (${omitted} more omitted)` : "TODO/FIXME comments";
				await ctx.ui.select(title, shown);
				return;
			}

			const suffix = omitted > 0 ? `\n... and ${omitted} more omitted` : "";
			ctx.ui.notify(`${matches.length} TODO/FIXME comment(s):\n${shown.join("\n")}${suffix}`, "info");
		},
	});
}
