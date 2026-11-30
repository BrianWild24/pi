/**
 * The `/todos` command as an extension: lists TODO and FIXME comments under the working directory.
 */

import type { ExtensionAPI } from "../../core/extensions/types.ts";
import { scanTodoComments, type TodoMatch } from "./scan.ts";

const MAX_SELECT_ENTRIES = 200;
const MAX_NOTIFY_ENTRIES = 20;

export default function todosExtension(pi: ExtensionAPI): void {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (_args, ctx) => {
			const matches = await scanTodoComments(ctx.cwd);
			if (matches.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}

			if (ctx.mode === "tui") {
				const shown = matches.slice(0, MAX_SELECT_ENTRIES);
				await ctx.ui.select(`${countLabel(matches.length, shown.length)}`, shown.map(formatMatch));
				return;
			}

			const shown = matches.slice(0, MAX_NOTIFY_ENTRIES);
			ctx.ui.notify([countLabel(matches.length, shown.length), ...shown.map(formatMatch)].join("\n"), "info");
		},
	});
}

function formatMatch(match: TodoMatch): string {
	return `${match.file}:${match.line} ${match.tag} ${match.text}`;
}

function countLabel(total: number, shown: number): string {
	const noun = total === 1 ? "comment" : "comments";
	return shown < total
		? `${total} TODO and FIXME ${noun} (showing the first ${shown})`
		: `${total} TODO and FIXME ${noun}`;
}
