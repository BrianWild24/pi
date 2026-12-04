import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import todoCommentsExtension, { scanTodoComments } from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

function createContext(cwd: string, select = vi.fn(), notify = vi.fn()): ExtensionCommandContext {
	return {
		mode: "print",
		hasUI: false,
		ui: { select, notify } as unknown as ExtensionCommandContext["ui"],
		cwd,
	} as unknown as ExtensionCommandContext;
}

type Handler = (args: string, ctx: ExtensionCommandContext) => Promise<void>;

function registerHandler(): Handler {
	const registerCommand = vi.fn();
	todoCommentsExtension({ registerCommand } as unknown as ExtensionAPI);
	expect(registerCommand).toHaveBeenCalledTimes(1);
	expect(registerCommand.mock.calls[0][0]).toBe("todos");
	return registerCommand.mock.calls[0][1].handler;
}

describe("todo-comments example extension", () => {
	let root: string;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "todo-comments-"));
	});

	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	function write(path: string, content: string | Buffer) {
		const full = join(root, path);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, content);
	}

	test("finds TODO and FIXME with file and line", async () => {
		write("a.ts", "const a = 1;\n// TODO: first\nconst b = 2;\n// FIXME broken\n");
		write("src/b.ts", "// TODO nested\n");
		write("c.ts", "const todos = 1; // TODOS and todo are not markers\n");

		const found = await scanTodoComments(root);

		expect(found).toEqual([
			{ file: "a.ts", line: 2, kind: "TODO", text: "// TODO: first" },
			{ file: "a.ts", line: 4, kind: "FIXME", text: "// FIXME broken" },
			{ file: "src/b.ts", line: 1, kind: "TODO", text: "// TODO nested" },
		]);
	});

	test("ignores node_modules, .git, dist, binary and oversized files", async () => {
		write("node_modules/pkg/index.js", "// TODO hidden\n");
		write(".git/info.txt", "TODO hidden\n");
		write("dist/out.js", "// FIXME hidden\n");
		write("image.bin", Buffer.from("TODO\0binary"));
		write("big.txt", `TODO\n${"x".repeat(1024 * 1024 + 1)}`);
		write("kept.ts", "// FIXME kept\n");

		const found = await scanTodoComments(root);

		expect(found.map((c) => c.file)).toEqual(["kept.ts"]);
	});

	test("filters by kind", async () => {
		write("a.ts", "// TODO one\n// FIXME two\n");

		expect((await scanTodoComments(root, "FIXME")).map((c) => c.kind)).toEqual(["FIXME"]);
		expect((await scanTodoComments(root, "TODO")).map((c) => c.kind)).toEqual(["TODO"]);
	});

	test("command applies the args filter and shows results in a selector", async () => {
		write("a.ts", "// TODO one\n// FIXME two\n");
		const select = vi.fn();
		const notify = vi.fn();

		await registerHandler()(" fixme ", createContext(root, select, notify));

		expect(notify).not.toHaveBeenCalled();
		expect(select).toHaveBeenCalledTimes(1);
		expect(select.mock.calls[0][1]).toEqual(["a.ts:2 [FIXME] // FIXME two"]);
	});

	test("command rejects an unknown filter", async () => {
		const select = vi.fn();
		const notify = vi.fn();

		await registerHandler()("bogus", createContext(root, select, notify));

		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith("Usage: /todos [todo|fixme]", "warning");
	});

	test("command notifies when nothing is found", async () => {
		write("a.ts", "const a = 1;\n");
		const select = vi.fn();
		const notify = vi.fn();

		await registerHandler()("", createContext(root, select, notify));

		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});
});
