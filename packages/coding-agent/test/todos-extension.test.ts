import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/core/event-bus.ts";
import { createExtensionRuntime, loadExtensionFromFactory } from "../src/core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../src/core/extensions/types.ts";
import todosExtension from "../src/extensions/todos/index.ts";

describe("todos extension", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-todos-"));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	async function runTodos(args: string, cwd: string) {
		const extension = await loadExtensionFromFactory(
			todosExtension,
			cwd,
			createEventBus(),
			createExtensionRuntime(),
			"builtin:todos",
		);
		const command = extension.commands.get("todos");
		const notify = vi.fn();
		// The handler only reads cwd and ui.notify.
		const ctx = { cwd, ui: { notify } } as unknown as ExtensionCommandContext;
		await command?.handler(args, ctx);
		return { notify, command };
	}

	it("registers /todos", async () => {
		const extension = await loadExtensionFromFactory(
			todosExtension,
			process.cwd(),
			createEventBus(),
			createExtensionRuntime(),
			"builtin:todos",
		);

		expect(extension.commands.get("todos")?.description).toBe("List TODO and FIXME comments in the repository");
	});

	it("lists hits grouped by file", async () => {
		writeFileSync(join(dir, "a.ts"), "// TODO one\nconst x = 1;\n// FIXME two\n");
		writeFileSync(join(dir, "b.ts"), "// TODO three\n");

		const { notify } = await runTodos("", dir);

		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith("a.ts:1 TODO one\na.ts:3 FIXME two\n\nb.ts:1 TODO three");
	});

	it("filters by kind", async () => {
		writeFileSync(join(dir, "a.ts"), "// TODO one\n// FIXME two\n");

		const { notify } = await runTodos("fixme", dir);

		expect(notify).toHaveBeenCalledWith("a.ts:2 FIXME two");
	});

	it("rejects an unknown filter", async () => {
		const { notify } = await runTodos("bogus", dir);

		expect(notify).toHaveBeenCalledWith("Usage: /todos [todo|fixme]", "error");
	});

	it("says so when nothing is found", async () => {
		const { notify } = await runTodos("", dir);

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found");
	});

	it("reports a scan failure as an error", async () => {
		const { notify } = await runTodos("", join(dir, "missing"));

		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0]?.[1]).toBe("error");
	});

	it("completes the filter argument", async () => {
		const { command } = await runTodos("", dir);

		expect(await command?.getArgumentCompletions?.("f")).toEqual([{ value: "fixme", label: "fixme" }]);
		expect(await command?.getArgumentCompletions?.("x")).toBeNull();
	});
});
