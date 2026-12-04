// Registers the built-in /todos command, which lists TODO and FIXME comments in the working directory.

import type { ExtensionAPI } from "../../core/extensions/types.ts";
import { scanTodos, type TodoHit } from "./scan.ts";

const KINDS = ["todo", "fixme"];

/** Adds `/todos [todo|fixme]`, which works in every mode because it only uses `ctx.ui.notify`. */
export default function todosExtension(pi: ExtensionAPI): void {
	pi.registerCommand("todos", {
		description: "List TODO and FIXME comments in the repository",
		getArgumentCompletions: (prefix) => {
			const matches = KINDS.filter((kind) => kind.startsWith(prefix.toLowerCase()));
			return matches.length > 0 ? matches.map((kind) => ({ value: kind, label: kind })) : null;
		},
		handler: async (args, ctx) => {
			const filter = args.trim().toLowerCase();
			if (filter !== "" && !KINDS.includes(filter)) {
				ctx.ui.notify("Usage: /todos [todo|fixme]", "error");
				return;
			}
			try {
				const scan = await scanTodos(ctx.cwd, {
					exec: (command, execArgs, options) => pi.exec(command, execArgs, options),
				});
				const hits = scan.hits.filter((hit) => filter === "" || hit.kind.toLowerCase() === filter);
				if (hits.length === 0) {
					ctx.ui.notify("No TODO or FIXME comments found");
					return;
				}
				const note = scan.truncated ? "\nResults are incomplete: the scan hit its hit or file-size limit." : "";
				ctx.ui.notify(`${formatHits(hits)}${note}`);
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}

/** One `path:line KIND text` line per hit, with a blank line between files. */
function formatHits(hits: TodoHit[]): string {
	const groups: string[][] = [];
	let currentFile: string | undefined;
	for (const hit of hits) {
		if (hit.file !== currentFile) {
			groups.push([]);
			currentFile = hit.file;
		}
		groups[groups.length - 1]?.push(`${hit.file}:${hit.line} ${hit.kind}${hit.text ? ` ${hit.text}` : ""}`);
	}
	return groups.map((lines) => lines.join("\n")).join("\n\n");
}
