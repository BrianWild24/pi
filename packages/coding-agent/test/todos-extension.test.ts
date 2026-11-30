import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/core/event-bus.ts";
import { createExtensionRuntime, loadExtensionFromFactory } from "../src/core/extensions/loader.ts";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionMode } from "../src/core/extensions/types.ts";
import todosExtension from "../src/extensions/todos/index.ts";
import { scanTodoComments } from "../src/extensions/todos/scan.ts";

let root: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "pi-todos-"));
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

async function writeTree(files: Record<string, string | Buffer>): Promise<void> {
	for (const [name, content] of Object.entries(files)) {
		const path = join(root, name);
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, content);
	}
}

describe("todos extension registration", () => {
	it("registers the /todos command", async () => {
		const runtime = createExtensionRuntime();
		const extension = await loadExtensionFromFactory(
			todosExtension,
			process.cwd(),
			createEventBus(),
			runtime,
			"builtin:todos",
		);

		expect(extension.commands.get("todos")?.description).toBe("List TODO and FIXME comments in the repository");
	});
});

describe("scanTodoComments", () => {
	it("finds TODO and FIXME comments with relative paths, sorted by file then line", async () => {
		await writeTree({
			"b.ts": "const a = 1;\n// FIXME: broken\n",
			"a.ts": "// TODO(sam): first\nconst x = 1;\n/* FIXME second */\r\n// TODO third\n",
		});

		expect(await scanTodoComments(root)).toEqual([
			{ file: "a.ts", line: 1, tag: "TODO", text: "first" },
			{ file: "a.ts", line: 3, tag: "FIXME", text: "second */" },
			{ file: "a.ts", line: 4, tag: "TODO", text: "third" },
			{ file: "b.ts", line: 2, tag: "FIXME", text: "broken" },
		]);
	});

	it("uses forward slashes for nested files and ignores lowercase todo", async () => {
		await writeTree({
			"src/deep/file.ts": "// todo: lowercase\n// TODO: upper\n",
		});

		expect(await scanTodoComments(root)).toEqual([{ file: "src/deep/file.ts", line: 2, tag: "TODO", text: "upper" }]);
	});

	it("skips build and dependency directories, binary files and large files", async () => {
		await writeTree({
			"node_modules/pkg/index.js": "// TODO: dependency\n",
			".git/hooks/note": "TODO: git\n",
			"dist/out.js": "// TODO: built\n",
			"binary.bin": Buffer.from("TODO: binary\0more"),
			"large.txt": `TODO: large\n${"x".repeat(1024 * 1024 + 1)}`,
			"kept.ts": "// TODO: kept\n",
		});

		expect(await scanTodoComments(root)).toEqual([{ file: "kept.ts", line: 1, tag: "TODO", text: "kept" }]);
	});

	it("returns no matches for a missing directory", async () => {
		expect(await scanTodoComments(join(root, "missing"))).toEqual([]);
	});
});

describe("/todos handler", () => {
	function createContext(mode: ExtensionMode) {
		const notify = vi.fn();
		const select = vi.fn(async () => undefined);
		const ctx = { mode, cwd: root, ui: { notify, select } } as unknown as ExtensionCommandContext;
		return { ctx, notify, select };
	}

	async function runHandler(ctx: ExtensionCommandContext): Promise<void> {
		let handler: ((args: string, ctx: ExtensionCommandContext) => Promise<void>) | undefined;
		const api = {
			registerCommand: (_name: string, options: { handler: typeof handler }) => {
				handler = options.handler;
			},
		} as unknown as ExtensionAPI;
		todosExtension(api);
		await handler?.("", ctx);
	}

	it("notifies when nothing is found", async () => {
		await writeTree({ "a.ts": "const a = 1;\n" });
		const { ctx, notify, select } = createContext("tui");

		await runHandler(ctx);

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	it("offers a selection in tui mode", async () => {
		await writeTree({ "a.ts": "// TODO: one\n// FIXME: two\n" });
		const { ctx, notify, select } = createContext("tui");

		await runHandler(ctx);

		expect(select).toHaveBeenCalledWith("2 TODO and FIXME comments", ["a.ts:1 TODO one", "a.ts:2 FIXME two"]);
		expect(notify).not.toHaveBeenCalled();
	});

	it("notifies a count and entries in other modes, and says when truncated", async () => {
		const lines = Array.from({ length: 25 }, (_, index) => `// TODO: item ${index + 1}\n`).join("");
		await writeTree({ "a.ts": lines });
		const { ctx, notify, select } = createContext("print");

		await runHandler(ctx);

		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledTimes(1);
		const [message, type] = notify.mock.calls[0] as [string, string];
		expect(type).toBe("info");
		const messageLines = message.split("\n");
		expect(messageLines[0]).toBe("25 TODO and FIXME comments (showing the first 20)");
		expect(messageLines).toHaveLength(21);
		expect(messageLines[1]).toBe("a.ts:1 TODO item 1");
	});
});
