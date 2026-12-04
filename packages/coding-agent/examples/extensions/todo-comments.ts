/**
 * TODO Comments
 *
 * Adds a /todos command that lists TODO and FIXME comments in the repository.
 * It runs `git grep`, so it respects .gitignore and skips binary files, and
 * it only works inside a git repository.
 *
 * Usage:
 *   /todos         List TODO and FIXME comments
 *   /todos todo    List only TODO comments
 *   /todos fixme   List only FIXME comments
 *
 * Start pi with this extension:
 *   pi -e ./examples/extensions/todo-comments.ts
 *
 * Name clash: examples/extensions/todo.ts also registers a /todos command. If
 * both extensions are loaded, pi exposes the commands as /todos:1 and /todos:2
 * (in load order) instead of /todos. Load only one of them to keep /todos.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_ITEMS = 200;
const KINDS = ["todo", "fixme"];

interface TodoMatch {
	path: string;
	line: string;
	text: string;
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const filtered = KINDS.filter((kind) => kind.startsWith(prefix.toLowerCase()));
			return filtered.length > 0 ? filtered.map((kind) => ({ value: kind, label: kind })) : null;
		},
		handler: async (args, ctx) => {
			const kind = args.trim().toLowerCase();
			if (kind && !KINDS.includes(kind)) {
				ctx.ui.notify(`Unknown argument "${args.trim()}". Use "todo" or "fixme".`, "error");
				return;
			}

			const result = await pi.exec("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"]);
			if (result.code === 1) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			if (result.code !== 0) {
				const reason = result.stderr.trim().split("\n")[0] || `git grep exited with code ${result.code}`;
				ctx.ui.notify(`Could not list TODO comments: ${reason}`, "error");
				return;
			}

			const pattern = kind ? new RegExp(`\\b${kind}\\b`, "i") : undefined;
			const matches = result.stdout
				.split("\n")
				.map(parseGrepLine)
				.filter((match): match is TodoMatch => match !== undefined)
				.filter((match) => !pattern || pattern.test(match.text));

			if (matches.length === 0) {
				ctx.ui.notify(`No ${kind ? kind.toUpperCase() : "TODO or FIXME"} comments found`, "info");
				return;
			}

			const shown = matches.slice(0, MAX_ITEMS);
			const items = shown.map((match) => `${match.path}:${match.line}  ${match.text.trim()}`);
			const title =
				matches.length > shown.length
					? `TODO/FIXME comments (showing first ${shown.length} of ${matches.length})`
					: `TODO/FIXME comments (${matches.length})`;
			await ctx.ui.select(title, items);
		},
	});
}

/** Parse a `path:line:text` line from `git grep -n`, splitting on the first two colons only. */
function parseGrepLine(line: string): TodoMatch | undefined {
	const first = line.indexOf(":");
	const second = line.indexOf(":", first + 1);
	if (first <= 0 || second === -1) return undefined;
	return { path: line.slice(0, first), line: line.slice(first + 1, second), text: line.slice(second + 1) };
}
