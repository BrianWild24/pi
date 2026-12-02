// The built-in /todos command: lists TODO and FIXME comments in the working directory.

import type { ExtensionAPI } from "../../core/extensions/types.ts";
import { findTodoComments } from "./scan.ts";

const MAX_LISTED = 50;

/** Register the /todos command, which works in every mode through `ctx.ui.notify`. */
export default function todosExtension(pi: ExtensionAPI): void {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		handler: async (_args, ctx) => {
			const comments = findTodoComments(ctx.cwd);
			if (comments.length === 0) {
				ctx.ui.notify("No TODO or FIXME comments found", "info");
				return;
			}
			const lines = comments
				.slice(0, MAX_LISTED)
				.map((comment) => `${comment.file}:${comment.line} ${comment.kind} ${comment.text}`.trimEnd());
			if (comments.length > MAX_LISTED) lines.push(`... ${comments.length - MAX_LISTED} more`);
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});
}
