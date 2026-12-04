/**
 * TODO Comments
 *
 * Adds a /todos command that lists TODO and FIXME comments in the repository.
 * It runs `git grep`, so it respects .gitignore and skips binary files, and it
 * only works inside a git repository.
 *
 *   /todos         list all TODO and FIXME comments
 *   /todos todo    list only TODO comments
 *   /todos fixme   list only FIXME comments
 *
 * NAME CLASH: examples/extensions/todo.ts (and plan-mode/) also register
 * /todos. When more than one of them is loaded, pi gives each duplicate a
 * numbered invocation name (/todos:1, /todos:2, ...) in load order. Load this
 * file without todo.ts to use plain /todos.
 *
 * Start pi with this extension:
 *   pi -e ./examples/extensions/todo-comments.ts
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type TodoKind = "TODO" | "FIXME";

interface TodoComment {
	file: string;
	line: number;
	kind: TodoKind;
	text: string;
}

const MAX_TEXT_LENGTH = 100;
const KIND_FILTERS = ["todo", "fixme"];

export default function todoCommentsExtension(pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const filtered = KIND_FILTERS.filter((kind) => kind.startsWith(prefix.toLowerCase()));
			return filtered.length > 0 ? filtered.map((kind) => ({ value: kind, label: kind })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter !== "" && !KIND_FILTERS.includes(filter)) {
				ctx.ui.notify(`Unknown filter "${filter}". Use "todo" or "fixme".`, "error");
				return;
			}

			const result = await pi.exec("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"], { cwd: ctx.cwd });

			// git grep exits with 1 when nothing matches; any other non-zero code is a real failure.
			if (result.code !== 0 && result.code !== 1) {
				const reason = result.stderr.trim() || `git grep exited with code ${result.code}`;
				ctx.ui.notify(`Could not search for TODO and FIXME comments: ${reason}`, "error");
				return;
			}

			const comments = parseGrepOutput(result.stdout).filter(
				(comment) => filter === "" || comment.kind.toLowerCase() === filter,
			);

			if (comments.length === 0) {
				ctx.ui.notify(
					filter === "" ? "No TODO or FIXME comments found" : `No ${filter.toUpperCase()} comments found`,
					"info",
				);
				return;
			}

			if (!ctx.hasUI) {
				const todoCount = comments.filter((comment) => comment.kind === "TODO").length;
				const fixmeCount = comments.length - todoCount;
				ctx.ui.notify(`Found ${comments.length} comments (${todoCount} TODO, ${fixmeCount} FIXME)`, "info");
				return;
			}

			await ctx.ui.select(
				`TODO/FIXME comments (${comments.length})`,
				comments.map((comment) => `${comment.file}:${comment.line} ${comment.kind} ${comment.text}`),
			);
		},
	});
}

/** Parse `git grep -n` output (`path:line:text`) into comments, skipping lines that do not fit. */
function parseGrepOutput(stdout: string): TodoComment[] {
	const comments: TodoComment[] = [];
	for (const row of stdout.split("\n")) {
		// Lazy path match so colons inside the matched text stay in the text.
		const match = /^(.+?):(\d+):(.*)$/.exec(row);
		if (!match) continue;
		const kind = /\b(TODO|FIXME)\b/.exec(match[3]);
		if (!kind) continue;
		comments.push({
			file: match[1],
			line: Number(match[2]),
			kind: kind[1] === "FIXME" ? "FIXME" : "TODO",
			text: truncate(match[3].trim()),
		});
	}
	return comments;
}

function truncate(text: string): string {
	return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 3)}...` : text;
}
