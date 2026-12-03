import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import todoCommentsExtension from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type RegisteredCommand = {
	description?: string;
	handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
};

describe("todo-comments example extension", () => {
	let cwd: string;
	let command: RegisteredCommand;
	let registerCommand: ReturnType<typeof vi.fn>;
	let select: ReturnType<typeof vi.fn>;
	let notify: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		cwd = mkdtempSync(join(tmpdir(), "todo-comments-"));
		registerCommand = vi.fn();
		todoCommentsExtension({ registerCommand } as unknown as ExtensionAPI);
		command = registerCommand.mock.calls[0][1] as RegisteredCommand;
		select = vi.fn();
		notify = vi.fn();
	});

	afterEach(() => {
		rmSync(cwd, { recursive: true, force: true });
	});

	function run(args = "") {
		const ctx = { cwd, ui: { select, notify } } as unknown as ExtensionCommandContext;
		return command.handler(args, ctx);
	}

	function write(relativePath: string, content: string | Buffer) {
		const full = join(cwd, relativePath);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, content);
	}

	test("registers a command named todos with a description", () => {
		expect(registerCommand).toHaveBeenCalledTimes(1);
		expect(registerCommand.mock.calls[0][0]).toBe("todos");
		expect(command.description).toBeTruthy();
	});

	test("finds TODO and FIXME in nested files with path, line, tag and text", async () => {
		write("src/a.ts", "const a = 1;\n// TODO: first thing\n");
		write("src/deep/b.ts", "// FIXME(bob) broken\n\n// TODO second\n");

		await run();

		expect(notify).not.toHaveBeenCalled();
		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", [
			"src/a.ts:2 [TODO] first thing",
			"src/deep/b.ts:1 [FIXME] bob) broken",
			"src/deep/b.ts:3 [TODO] second",
		]);
	});

	test("ignores node_modules, .git, dist and binary files", async () => {
		write("node_modules/pkg/index.js", "// TODO in node_modules\n");
		write(".git/hooks/note", "TODO in git\n");
		write("dist/out.js", "// TODO in dist\n");
		write("image.bin", Buffer.from("TODO binary\0\0data"));
		write("kept.ts", "// TODO kept\n");

		await run();

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", ["kept.ts:1 [TODO] kept"]);
	});

	test("filters by tag and reports an error for an unknown argument", async () => {
		write("a.ts", "// TODO one\n// FIXME two\n");

		await run("todo");
		expect(select).toHaveBeenLastCalledWith("TODO/FIXME comments", ["a.ts:1 [TODO] one"]);

		await run("fixme");
		expect(select).toHaveBeenLastCalledWith("TODO/FIXME comments", ["a.ts:2 [FIXME] two"]);

		select.mockClear();
		await run("bogus");
		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("bogus"), "error");
	});

	test("notifies when nothing is found and does not open the selector", async () => {
		write("a.ts", "const a = 1;\n");

		await run();

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	test("truncates output at the cap and says so in the title", async () => {
		const lines = Array.from({ length: 250 }, (_, i) => `// TODO item ${i}`).join("\n");
		write("many.ts", lines);

		await run();

		expect(select).toHaveBeenCalledTimes(1);
		const [title, items] = select.mock.calls[0] as [string, string[]];
		expect(items).toHaveLength(200);
		expect(title).toContain("first 200 of 250");
		expect(items[0]).toBe("many.ts:1 [TODO] item 0");
	});
});
