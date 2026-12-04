/**
 * Todo Comments Extension
 *
 * Adds a /todos command that lists the TODO and FIXME comments in the current
 * git repository, using `git grep`.
 *
 * Usage:
 * 1. Copy this file to ~/.pi/agent/extensions/ or your project's .pi/extensions/,
 *    or run `pi --extension path/to/todo-comments.ts`
 * 2. Use /todos to list all TODO and FIXME comments
 * 3. Use /todos todo or /todos fixme to show only one kind
 *
 * Without UI (print and JSON modes) the list is sent as one notification
 * instead of a selector.
 *
 * Conflict: examples/extensions/todo.ts also registers a /todos command (it
 * shows the session todo list). Both examples use the same command name, so
 * load only one of them at a time.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type TodoKind = "TODO" | "FIXME";

export interface TodoComment {
	file: string;
	line: number;
	kind: TodoKind;
	text: string;
}

/** Maximum number of comments shown in the selector. */
const MAX_ITEMS = 200;

const GREP_PATTERN = "\\b(TODO|FIXME)\\b";
const GREP_LINE = /^(.+?):(\d+):(.*)$/;
const MARKER = /\b(TODO|FIXME)\b[\s:;-]*/;

export default function todoCommentsExtension(pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the git repository",
		getArgumentCompletions: (prefix) => {
			const kinds = ["todo", "fixme"];
			const filtered = kinds.filter((k) => k.startsWith(prefix.toLowerCase()));
			return filtered.length > 0 ? filtered.map((k) => ({ value: k, label: k })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toUpperCase();
			if (filter !== "" && filter !== "TODO" && filter !== "FIXME") {
				ctx.ui.notify(`Unknown filter "${args.trim()}". Use todo or fixme`, "error");
				return;
			}

			const result = await pi.exec("git", ["grep", "-nE", GREP_PATTERN], { cwd: ctx.cwd });

			// git grep exits with 1 when nothing matches
			if (result.code === 1) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			if (result.code !== 0) {
				const reason = result.stderr.trim() || `git grep exited with code ${result.code}`;
				ctx.ui.notify(`Could not search for TODO and FIXME comments: ${reason}`, "error");
				return;
			}

			const comments = parseTodoComments(result.stdout).filter((c) => filter === "" || c.kind === filter);
			if (comments.length === 0) {
				ctx.ui.notify(`No ${filter || "TODO or FIXME"} comments found`, "info");
				return;
			}

			const shown = comments.slice(0, MAX_ITEMS);
			const items = shown.map(formatTodoComment);

			if (!ctx.hasUI) {
				ctx.ui.notify(items.join("\n"), "info");
				return;
			}

			const title =
				shown.length < comments.length
					? `TODO/FIXME comments (showing first ${shown.length} of ${comments.length})`
					: "TODO/FIXME comments";
			await ctx.ui.select(title, items);
		},
	});
}

/** Parses `git grep -n` output (`file:line:content`) into TODO and FIXME comments; lines that do not match are skipped. */
export function parseTodoComments(grepOutput: string): TodoComment[] {
	const comments: TodoComment[] = [];
	for (const rawLine of grepOutput.split("\n")) {
		const parsed = GREP_LINE.exec(rawLine.replace(/\r$/, ""));
		if (!parsed) continue;
		const [, file, lineNumber, content] = parsed;
		const marker = MARKER.exec(content);
		if (!marker) continue;
		comments.push({
			file,
			line: Number(lineNumber),
			kind: marker[1] as TodoKind, // the regex only captures TODO or FIXME
			text: content.slice(marker.index + marker[0].length).trim(),
		});
	}
	return comments;
}

function formatTodoComment(comment: TodoComment): string {
	return `${comment.file}:${comment.line} ${comment.kind} ${comment.text}`.trimEnd();
}
