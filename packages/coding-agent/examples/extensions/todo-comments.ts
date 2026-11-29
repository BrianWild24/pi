/**
 * TODO Comments Extension
 *
 * Adds a /todos command that lists the TODO and FIXME comments in the
 * repository of the current working directory, using `git grep` (which
 * respects .gitignore and skips binary files).
 *
 * Usage:
 * 1. pi --extension examples/extensions/todo-comments.ts
 * 2. /todos to list all TODO and FIXME comments
 * 3. /todos todo or /todos fixme to list only one kind
 *
 * Conflict: examples/extensions/todo.ts also registers a /todos command (its
 * session todo list). Do not load both extensions together. If you do, pi does
 * not fail: it exposes the commands as /todos:1 and /todos:2 in load order.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type TodoKind = "TODO" | "FIXME";

interface TodoComment {
	file: string;
	line: number;
	kind: TodoKind;
	text: string;
}

const MAX_ENTRIES = 50;

const KIND_PATTERN = /\b(TODO|FIXME)\b/;
const GREP_LINE_PATTERN = /^(.+?):(\d+):(.*)$/;

export default function (pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const kinds = ["todo", "fixme"];
			const filtered = kinds.filter((kind) => kind.startsWith(prefix.toLowerCase()));
			return filtered.length > 0 ? filtered.map((kind) => ({ value: kind, label: kind })) : null;
		},
		handler: async (args, ctx) => {
			const filterArg = args.trim().toLowerCase();
			if (filterArg !== "" && filterArg !== "todo" && filterArg !== "fixme") {
				ctx.ui.notify("Usage: /todos [todo|fixme]", "error");
				return;
			}

			const result = await pi.exec("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"], { cwd: ctx.cwd });

			// git grep exits with 1 and prints nothing to stderr when there is no match.
			if (result.code !== 0 && !(result.code === 1 && result.stderr.trim() === "")) {
				const reason = result.stderr.trim() || `git grep exited with code ${result.code}`;
				ctx.ui.notify(`Failed to search for TODO comments: ${reason}`, "error");
				return;
			}

			const comments = parseGrepOutput(result.stdout).filter(
				(comment) => filterArg === "" || comment.kind.toLowerCase() === filterArg,
			);
			if (comments.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}

			ctx.ui.notify(formatComments(comments), "info");
		},
	});
}

function parseGrepOutput(stdout: string): TodoComment[] {
	const comments: TodoComment[] = [];
	for (const rawLine of stdout.split("\n")) {
		const match = GREP_LINE_PATTERN.exec(rawLine);
		if (!match) continue;
		const text = match[3].trim();
		const kind = KIND_PATTERN.exec(text)?.[1];
		if (kind !== "TODO" && kind !== "FIXME") continue;
		comments.push({ file: match[1], line: Number(match[2]), kind, text });
	}
	return comments;
}

function formatComments(comments: TodoComment[]): string {
	const shown = comments.slice(0, MAX_ENTRIES);
	const lines = shown.map((comment) => `${comment.file}:${comment.line} [${comment.kind}] ${comment.text}`);
	const hidden = comments.length - shown.length;
	if (hidden > 0) {
		lines.push(`... ${hidden} more`);
	}
	return [`${comments.length} TODO/FIXME comment(s):`, ...lines].join("\n");
}
