import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEventBus } from "../src/core/event-bus.ts";
import { createExtensionRuntime, loadExtensionFromFactory } from "../src/core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../src/core/extensions/types.ts";
import todosExtension from "../src/extensions/todos/index.ts";

describe("todos extension", () => {
	const dirs: string[] = [];

	afterEach(() => {
		while (dirs.length > 0) rmSync(dirs.pop() ?? "", { recursive: true, force: true });
	});

	function project(): string {
		const root = mkdtempSync(join(tmpdir(), "pi-todos-extension-"));
		dirs.push(root);
		mkdirSync(join(root, "src"));
		mkdirSync(join(root, "node_modules"));
		writeFileSync(join(root, "src/a.ts"), "// TODO first\nconst x = 1;\n// FIXME second\n");
		writeFileSync(join(root, "src/b.ts"), "// TODO third\n");
		writeFileSync(join(root, "node_modules/dep.js"), "// TODO ignored\n");
		return root;
	}

	async function run(cwd: string, args: string): Promise<{ text: string; level?: string }[]> {
		const extension = await loadExtensionFromFactory(
			todosExtension,
			cwd,
			createEventBus(),
			createExtensionRuntime(),
			"builtin:todos",
		);
		const notifications: { text: string; level?: string }[] = [];
		// The handler only uses cwd and ui.notify.
		const ctx = {
			cwd,
			ui: { notify: (text: string, level?: string) => notifications.push({ text, level }) },
		} as unknown as ExtensionCommandContext;
		await extension.commands.get("todos")?.handler(args, ctx);
		return notifications;
	}

	it("registers /todos with a description", async () => {
		const extension = await loadExtensionFromFactory(
			todosExtension,
			process.cwd(),
			createEventBus(),
			createExtensionRuntime(),
			"builtin:todos",
		);
		expect(extension.commands.get("todos")?.description).toBe("List TODO and FIXME comments in the repository");
	});

	it("reports matches grouped by file with a total", async () => {
		const notifications = await run(project(), "");
		expect(notifications).toHaveLength(1);
		expect(notifications[0]?.text).toBe(
			[
				"src/a.ts",
				"  src/a.ts:1 TODO first",
				"  src/a.ts:3 FIXME second",
				"src/b.ts",
				"  src/b.ts:1 TODO third",
				"",
				"3 found",
			].join("\n"),
		);
	});

	it("filters by kind", async () => {
		const root = project();
		const fixme = await run(root, "fixme");
		expect(fixme[0]?.text).toBe("src/a.ts\n  src/a.ts:3 FIXME second\n\n1 found");
		const todo = await run(root, " TODO ");
		expect(todo[0]?.text).toContain("src/b.ts:1 TODO third");
		expect(todo[0]?.text).not.toContain("FIXME");
	});

	it("reports when nothing is found", async () => {
		const root = mkdtempSync(join(tmpdir(), "pi-todos-extension-"));
		dirs.push(root);
		writeFileSync(join(root, "a.ts"), "const x = 1;\n");
		expect(await run(root, "")).toEqual([{ text: "No TODO or FIXME comments found", level: "info" }]);
	});

	it("rejects an unknown argument", async () => {
		const notifications = await run(project(), "bug");
		expect(notifications).toEqual([{ text: "Usage: /todos [todo|fixme]", level: "error" }]);
	});
});
