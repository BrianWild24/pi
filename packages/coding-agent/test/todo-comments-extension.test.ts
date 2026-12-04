import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import todoCommentsExtension, { scanTodoComments } from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext, RegisteredCommand } from "../src/core/extensions/index.ts";

type CommandOptions = Omit<RegisteredCommand, "name" | "sourceInfo">;

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "todo-comments-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(relativePath: string, content: string | Buffer): void {
	const fullPath = join(root, relativePath);
	mkdirSync(join(fullPath, ".."), { recursive: true });
	writeFileSync(fullPath, content);
}

function registerCommand(): { name: string; options: CommandOptions } {
	const registerCommandMock = vi.fn();
	const api = { registerCommand: registerCommandMock } as unknown as ExtensionAPI;
	todoCommentsExtension(api);
	expect(registerCommandMock).toHaveBeenCalledTimes(1);
	const [name, options] = registerCommandMock.mock.calls[0] as [string, CommandOptions];
	return { name, options };
}

function createContext(hasUI = true) {
	const notify = vi.fn();
	const select = vi.fn().mockResolvedValue(undefined);
	const ctx = {
		mode: hasUI ? "tui" : "print",
		hasUI,
		cwd: root,
		ui: { notify, select },
	} as unknown as ExtensionCommandContext;
	return { ctx, notify, select };
}

describe("scanTodoComments", () => {
	test("finds TODO and FIXME with file, line and text, sorted by file then line", () => {
		write("b.ts", "const a = 1;\n// FIXME: broken parse\n");
		write("src/a.ts", "// TODO(me): later\nconst x = 1;\n// TODO write docs\n");

		expect(scanTodoComments(root)).toEqual([
			{ file: "b.ts", line: 2, kind: "FIXME", text: "broken parse" },
			{ file: "src/a.ts", line: 1, kind: "TODO", text: "me): later" },
			{ file: "src/a.ts", line: 3, kind: "TODO", text: "write docs" },
		]);
	});

	test("ignores node_modules, .git and dist", () => {
		write("node_modules/pkg/index.js", "// TODO: dep\n");
		write(".git/info.txt", "TODO: git\n");
		write("dist/out.js", "// FIXME: built\n");
		write("keep.ts", "// TODO: keep\n");

		expect(scanTodoComments(root).map((c) => c.file)).toEqual(["keep.ts"]);
	});

	test("matches whole words only", () => {
		write("words.txt", "TODOS list\nmastodon\nFIXMEs\nXTODO\n");

		expect(scanTodoComments(root)).toEqual([]);
	});

	test("skips binary and oversized files", () => {
		write("image.bin", Buffer.from([0, 1, 2, 0x54, 0x4f, 0x44, 0x4f]));
		write("binary-with-todo.bin", Buffer.concat([Buffer.from("TODO: x\n"), Buffer.from([0])]));
		write("huge.txt", `TODO: huge\n${"a".repeat(1024 * 1024)}`);
		write("ok.txt", "TODO: ok\n");

		expect(scanTodoComments(root).map((c) => c.file)).toEqual(["ok.txt"]);
	});
});

describe("todo-comments command", () => {
	test("is registered as todo-comments", () => {
		const { name, options } = registerCommand();

		expect(name).toBe("todo-comments");
		expect(options.description).toBeTruthy();
	});

	test("completes filter arguments", async () => {
		const { options } = registerCommand();

		expect(await options.getArgumentCompletions?.("f")).toEqual([{ value: "fixme", label: "fixme" }]);
		expect(await options.getArgumentCompletions?.("x")).toBeNull();
	});

	test("notifies when nothing is found", async () => {
		write("a.ts", "const a = 1;\n");
		const { options } = registerCommand();
		const { ctx, notify, select } = createContext();

		await options.handler("", ctx);

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	test("selects from the matches", async () => {
		write("a.ts", "// TODO: one\n// FIXME: two\n");
		const { options } = registerCommand();
		const { ctx, notify, select } = createContext();

		await options.handler("", ctx);

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", ["a.ts:1 TODO one", "a.ts:2 FIXME two"]);
		expect(notify).not.toHaveBeenCalled();
	});

	test("filters by kind", async () => {
		write("a.ts", "// TODO: one\n// FIXME: two\n");
		const { options } = registerCommand();

		const todo = createContext();
		await options.handler("todo", todo.ctx);
		expect(todo.select).toHaveBeenCalledWith("TODO/FIXME comments", ["a.ts:1 TODO one"]);

		const fixme = createContext();
		await options.handler(" FIXME ", fixme.ctx);
		expect(fixme.select).toHaveBeenCalledWith("TODO/FIXME comments", ["a.ts:2 FIXME two"]);
	});

	test("warns on an unknown filter", async () => {
		write("a.ts", "// TODO: one\n");
		const { options } = registerCommand();
		const { ctx, notify, select } = createContext();

		await options.handler("bogus", ctx);

		expect(notify).toHaveBeenCalledWith('Unknown filter "bogus". Use todo or fixme.', "warning");
		expect(select).not.toHaveBeenCalled();
	});

	test("caps the list and says so in the title", async () => {
		write("many.txt", Array.from({ length: 205 }, (_, i) => `TODO: item ${i}`).join("\n"));
		const { options } = registerCommand();
		const { ctx, select } = createContext();

		await options.handler("", ctx);

		const [title, items] = select.mock.calls[0] as [string, string[]];
		expect(title).toBe("TODO/FIXME comments (showing first 200 of 205)");
		expect(items).toHaveLength(200);
	});

	test("only notifies a summary without dialog UI", async () => {
		write("a.ts", "// TODO: one\n");
		const { options } = registerCommand();
		const { ctx, notify, select } = createContext(false);

		await options.handler("", ctx);

		expect(notify).toHaveBeenCalledWith("1 TODO/FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});
});
