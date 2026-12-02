import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/core/event-bus.ts";
import { createExtensionRuntime, loadExtensionFromFactory } from "../src/core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../src/core/extensions/types.ts";
import todosExtension from "../src/extensions/todos/index.ts";
import { findTodoComments } from "../src/extensions/todos/scan.ts";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "pi-todos-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(path: string, content: string | Buffer): void {
	const full = join(root, path);
	mkdirSync(join(full, ".."), { recursive: true });
	writeFileSync(full, content);
}

async function loadTodosCommand() {
	const extension = await loadExtensionFromFactory(
		todosExtension,
		process.cwd(),
		createEventBus(),
		createExtensionRuntime(),
		"builtin:todos",
	);
	return extension.commands.get("todos");
}

async function runHandler(): Promise<ReturnType<typeof vi.fn>> {
	const command = await loadTodosCommand();
	const notify = vi.fn();
	const ctx = { cwd: root, ui: { notify } } as unknown as ExtensionCommandContext;
	await command?.handler("", ctx);
	return notify;
}

describe("todos extension registration", () => {
	it("registers the /todos command", async () => {
		const command = await loadTodosCommand();
		expect(command?.description).toBe("List TODO and FIXME comments in the repository");
	});
});

describe("findTodoComments", () => {
	it("finds TODO and FIXME comments with line numbers, owners and colons", () => {
		write("a.ts", "const a = 1;\n// TODO: first\n\n// FIXME(sam) second\n/* TODO third */\n");

		expect(findTodoComments(root)).toEqual([
			{ kind: "TODO", file: "a.ts", line: 2, text: "first" },
			{ kind: "FIXME", file: "a.ts", line: 4, text: "second" },
			{ kind: "TODO", file: "a.ts", line: 5, text: "third */" },
		]);
	});

	it("reports relative paths sorted by file then line", () => {
		write("z.ts", "// TODO z\n");
		write("src/b.ts", "x\n// TODO b2\n// TODO b3\n");
		write("src/a.ts", "// FIXME a\n");

		expect(findTodoComments(root).map((entry) => `${entry.file}:${entry.line}`)).toEqual([
			"src/a.ts:1",
			"src/b.ts:2",
			"src/b.ts:3",
			"z.ts:1",
		]);
	});

	it("skips .git, node_modules and dist", () => {
		write("node_modules/pkg/index.js", "// TODO hidden\n");
		write(".git/info/notes", "TODO hidden\n");
		write("dist/out.js", "// FIXME hidden\n");
		write("src/kept.ts", "// TODO kept\n");

		expect(findTodoComments(root).map((entry) => entry.file)).toEqual(["src/kept.ts"]);
	});

	it("skips binary files, large files and symlinks", () => {
		write("binary.bin", Buffer.from("TODO text\0more"));
		write("large.txt", `TODO big\n${"x".repeat(200)}`);
		write("real.txt", "TODO real\n");
		symlinkSync(join(root, "real.txt"), join(root, "link.txt"));

		expect(findTodoComments(root, { maxFileSize: 100 }).map((entry) => entry.file)).toEqual(["real.txt"]);
	});

	it("ignores lowercase and embedded words", () => {
		write("a.ts", "// todo lower\n// TODOS plural\n// MYTODO embedded\n// TODO_X embedded\n// FIXMEs plural\n");

		expect(findTodoComments(root)).toEqual([]);
	});
});

describe("/todos handler", () => {
	it("notifies when nothing is found", async () => {
		write("a.ts", "const a = 1;\n");

		const notify = await runHandler();

		expect(notify).toHaveBeenCalledExactlyOnceWith("No TODO or FIXME comments found", "info");
	});

	it("lists path:line KIND text lines", async () => {
		write("a.ts", "// TODO: one\n// FIXME two\n");

		const notify = await runHandler();

		expect(notify).toHaveBeenCalledExactlyOnceWith("a.ts:1 TODO one\na.ts:2 FIXME two", "info");
	});

	it("caps the list at 50 entries and reports the rest", async () => {
		write("a.ts", Array.from({ length: 55 }, (_, index) => `// TODO item ${index + 1}`).join("\n"));

		const notify = await runHandler();

		expect(notify).toHaveBeenCalledTimes(1);
		const [message, type] = notify.mock.calls[0];
		const lines = String(message).split("\n");
		expect(type).toBe("info");
		expect(lines).toHaveLength(51);
		expect(lines[0]).toBe("a.ts:1 TODO item 1");
		expect(lines[49]).toBe("a.ts:50 TODO item 50");
		expect(lines[50]).toBe("... 5 more");
	});
});
