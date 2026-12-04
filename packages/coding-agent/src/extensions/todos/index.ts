// Built-in /todos command: lists TODO and FIXME comments found in the project directory.

import type { ExtensionAPI } from "../../core/extensions/types.ts";
import { MAX_TODO_MATCHES, scanTodos, type TodoMatch } from "./scan.ts";

const NO_MATCHES_MESSAGE = "No TODO or FIXME comments found";

/** Registers the `/todos [todo|fixme]` command. */
export default function todosExtension(pi: ExtensionAPI): void {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter !== "" && filter !== "todo" && filter !== "fixme") {
				ctx.ui.notify("Usage: /todos [todo|fixme]", "error");
				return;
			}
			const matches = (await scanTodos(ctx.cwd)).filter(
				(match) => filter === "" || match.kind.toLowerCase() === filter,
			);
			ctx.ui.notify(matches.length === 0 ? NO_MATCHES_MESSAGE : formatTodos(matches), "info");
		},
	});
}

// Matches arrive sorted by file, so consecutive matches of one file form a group.
function formatTodos(matches: TodoMatch[]): string {
	const lines: string[] = [];
	let currentFile: string | undefined;
	for (const match of matches) {
		if (match.file !== currentFile) {
			currentFile = match.file;
			lines.push(match.file);
		}
		lines.push(`  ${match.file}:${match.line} ${match.kind} ${match.text}`.trimEnd());
	}
	const limited = matches.length >= MAX_TODO_MATCHES ? ` (limited to the first ${MAX_TODO_MATCHES})` : "";
	lines.push("", `${matches.length} found${limited}`);
	return lines.join("\n");
}
