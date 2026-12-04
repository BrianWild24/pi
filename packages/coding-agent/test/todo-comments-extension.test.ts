import { describe, expect, it, vi } from "vitest";
import todoComments, { parseTodoMatches } from "../examples/extensions/todo-comments.ts";
import type { ExecResult, ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type CommandHandler = (args: string, ctx: ExtensionCommandContext) => Promise<void>;

function result(code: number, stdout = ""): ExecResult {
	return { stdout, stderr: "", code, killed: false, truncated: false };
}

function setup(execResult: ExecResult, hasUI = true) {
	const registered: Array<{ name: string; description?: string; handler: CommandHandler }> = [];
	const exec = vi.fn<ExtensionAPI["exec"]>().mockResolvedValue(execResult);
	const api = {
		registerCommand: (name: string, options: { description?: string; handler: CommandHandler }) => {
			registered.push({ name, ...options });
		},
		exec,
	} as unknown as ExtensionAPI;

	todoComments(api);

	const select = vi.fn().mockResolvedValue(undefined);
	const notify = vi.fn();
	const ctx = { hasUI, ui: { select, notify } } as unknown as ExtensionCommandContext;

	return { command: registered[0], registered, exec, select, notify, ctx };
}

describe("todo-comments example", () => {
	it("registers a command named todos", () => {
		const { registered, exec } = setup(result(1));

		expect(registered).toHaveLength(1);
		expect(registered[0].name).toBe("todos");
		expect(registered[0].description).toBe("List TODO and FIXME comments in the repository");
		expect(exec).not.toHaveBeenCalled();
	});

	describe("parseTodoMatches", () => {
		it("extracts file, line, kind and text", () => {
			const matches = parseTodoMatches("src/a.ts:12:\t// TODO tidy this\nsrc/b.ts:3:/* FIXME broken */\n");

			expect(matches).toEqual([
				{ file: "src/a.ts", line: 12, kind: "TODO", text: "// TODO tidy this" },
				{ file: "src/b.ts", line: 3, kind: "FIXME", text: "/* FIXME broken */" },
			]);
		});

		it("keeps colons inside the text", () => {
			const matches = parseTodoMatches("a.ts:1:// TODO: handle http://x:80 case");

			expect(matches).toEqual([{ file: "a.ts", line: 1, kind: "TODO", text: "// TODO: handle http://x:80 case" }]);
		});

		it("ignores blank lines", () => {
			expect(parseTodoMatches("\n  \na.ts:1:// TODO x\n\n")).toHaveLength(1);
			expect(parseTodoMatches("")).toEqual([]);
		});

		it("sorts by file, then numerically by line", () => {
			const matches = parseTodoMatches("b.ts:1:// TODO b\na.ts:10:// TODO a10\na.ts:2:// FIXME a2");

			expect(matches.map((m) => `${m.file}:${m.line}`)).toEqual(["a.ts:2", "a.ts:10", "b.ts:1"]);
		});
	});

	describe("handler", () => {
		it("runs git grep and lists sorted file:line items with select when a UI is available", async () => {
			const { command, ctx, exec, select, notify } = setup(
				result(0, "b.ts:4:// FIXME later\na.ts:9:// TODO soon\n"),
			);

			await command.handler("", ctx);

			expect(exec).toHaveBeenCalledWith("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"]);
			expect(select).toHaveBeenCalledWith("TODO/FIXME comments", [
				"a.ts:9 TODO // TODO soon",
				"b.ts:4 FIXME // FIXME later",
			]);
			expect(notify).not.toHaveBeenCalled();
		});

		it("notifies info and does not select when there are no matches", async () => {
			const { command, ctx, select, notify } = setup(result(1, ""));

			await command.handler("", ctx);

			expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
			expect(select).not.toHaveBeenCalled();
		});

		it("notifies a warning when git fails", async () => {
			const { command, ctx, select, notify } = setup(result(128, ""));

			await command.handler("", ctx);

			expect(notify).toHaveBeenCalledTimes(1);
			expect(notify.mock.calls[0][1]).toBe("warning");
			expect(notify.mock.calls[0][0]).toContain("128");
			expect(select).not.toHaveBeenCalled();
		});

		it("uses notify only when there is no UI", async () => {
			const { command, ctx, select, notify } = setup(result(0, "a.ts:1:// TODO one\nb.ts:2:// FIXME two\n"), false);

			await command.handler("", ctx);

			expect(select).not.toHaveBeenCalled();
			expect(notify).toHaveBeenCalledTimes(1);
			const [message, type] = notify.mock.calls[0];
			expect(type).toBe("info");
			expect(message).toContain("2 TODO/FIXME comment(s)");
			expect(message).toContain("a.ts:1 TODO // TODO one");
			expect(message).toContain("b.ts:2 FIXME // FIXME two");
		});

		it("caps the notification and says how many entries were omitted", async () => {
			const rows = Array.from({ length: 25 }, (_, i) => `f.ts:${i + 1}:// TODO item ${i + 1}`).join("\n");
			const { command, ctx, notify } = setup(result(0, rows), false);

			await command.handler("", ctx);

			const message: string = notify.mock.calls[0][0];
			expect(message).toContain("25 TODO/FIXME comment(s)");
			expect(message).toContain("f.ts:20 TODO");
			expect(message).not.toContain("f.ts:21 TODO");
			expect(message).toContain("... and 5 more omitted");
		});

		it("caps the select list and says how many entries were omitted in the title", async () => {
			const rows = Array.from({ length: 25 }, (_, i) => `f.ts:${i + 1}:// FIXME item ${i + 1}`).join("\n");
			const { command, ctx, select } = setup(result(0, rows), true);

			await command.handler("", ctx);

			const [title, items] = select.mock.calls[0];
			expect(title).toBe("TODO/FIXME comments (5 more omitted)");
			expect(items).toHaveLength(20);
		});
	});
});
