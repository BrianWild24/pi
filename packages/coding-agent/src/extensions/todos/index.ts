// Built-in extension that registers /todos, which lists TODO and FIXME comments in the project.

import type { ExtensionAPI, ExtensionCommandContext } from "../../core/extensions/types.ts";
import { scanTodos, type TodoItem, type TodoKind } from "./scan.ts";

const USAGE = "Usage: /todos [todo|fixme]";

/** Register the /todos command. */
export default function todosExtension(pi: ExtensionAPI): void {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const matches = ["todo", "fixme"].filter((name) => name.startsWith(prefix.toLowerCase()));
			return matches.length > 0 ? matches.map((name) => ({ value: name, label: name })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter !== "" && filter !== "todo" && filter !== "fixme") {
				ctx.ui.notify(USAGE, "warning");
				return;
			}
			const kind: TodoKind | undefined = filter === "" ? undefined : filter === "todo" ? "TODO" : "FIXME";
			await listTodos(kind, ctx);
		},
	});
}

async function listTodos(kind: TodoKind | undefined, ctx: ExtensionCommandContext): Promise<void> {
	const label = kind ?? "TODO or FIXME";
	let result: Awaited<ReturnType<typeof scanTodos>>;
	try {
		result = await scanTodos(ctx.cwd, { kind });
	} catch (error) {
		ctx.ui.notify(`/todos failed: ${error instanceof Error ? error.message : String(error)}`, "error");
		return;
	}
	if (result.items.length === 0) {
		ctx.ui.notify(`No ${label} comments found`, "info");
		return;
	}

	const lines = result.items.map(formatItem);
	const title = result.capped
		? `${label} comments (first ${result.items.length}, more not shown)`
		: `${label} comments (${result.items.length})`;
	if (ctx.hasUI) {
		await ctx.ui.select(title, lines);
		return;
	}
	ctx.ui.notify(`${title}\n${lines.join("\n")}`, "info");
}

function formatItem(item: TodoItem): string {
	return `${item.file}:${item.line}  ${item.kind}${item.text ? ` ${item.text}` : ""}`;
}
