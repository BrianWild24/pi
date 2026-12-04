import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEventBus } from "../src/core/event-bus.ts";
import { createExtensionRuntime, loadExtensionFromFactory } from "../src/core/extensions/loader.ts";
import type { ExtensionCommandContext } from "../src/core/extensions/types.ts";
import todosExtension from "../src/extensions/todos/index.ts";
import { scanTodos } from "../src/extensions/todos/scan.ts";
import { getToolPath } from "../src/utils/tools-manager.ts";

const dirs: string[] = [];

afterEach(() => {
	while (dirs.length > 0) rmSync(dirs.pop() ?? "", { recursive: true, force: true });
});

function makeRepo(files: Record<string, string | Buffer>): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-todos-"));
	dirs.push(dir);
	for (const [name, content] of Object.entries(files)) {
		const path = join(dir, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);
	}
	return dir;
}

describe("todos extension", () => {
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

	it("rejects an unknown argument with the usage line", async () => {
		const runtime = createExtensionRuntime();
		const extension = await loadExtensionFromFactory(
			todosExtension,
			process.cwd(),
			createEventBus(),
			runtime,
			"builtin:todos",
		);
		const notices: Array<{ message: string; type?: string }> = [];
		const ctx = {
			cwd: process.cwd(),
			hasUI: false,
			ui: { notify: (message: string, type?: string) => notices.push({ message, type }) },
		} as unknown as ExtensionCommandContext;

		await extension.commands.get("todos")?.handler("bogus", ctx);

		expect(notices).toEqual([{ message: "Usage: /todos [todo|fixme]", type: "warning" }]);
	});
});

// The scanner runs ripgrep, as the grep tool does. Without it (offline sandbox) these tests cannot run.
describe.skipIf(getToolPath("rg") === null)("scanTodos", () => {
	it("finds TODO and FIXME comments with line numbers, sorted by file then line", async () => {
		const dir = makeRepo({
			"b.ts": "const a = 1;\n// FIXME: broken\n",
			"a.ts": "// TODO first\nconst x = 1;\n\n/* TODO(bob): second */\n",
			"src/c.py": "x = 1\n# TODO third\n",
		});

		const result = await scanTodos(dir);

		expect(result.capped).toBe(false);
		expect(result.items).toEqual([
			{ file: "a.ts", line: 1, kind: "TODO", text: "first" },
			{ file: "a.ts", line: 4, kind: "TODO", text: "(bob): second" },
			{ file: "b.ts", line: 2, kind: "FIXME", text: "broken" },
			{ file: "src/c.py", line: 2, kind: "TODO", text: "third" },
		]);
	});

	it("matches whole words only and ignores keywords outside comments", async () => {
		const dir = makeRepo({
			"a.ts": "const TODOS = 1;\n// TODOS later\nconst s = 'TODO';\n// real TODO here\n",
		});

		const result = await scanTodos(dir);

		expect(result.items.map((item) => item.line)).toEqual([4]);
	});

	it("filters by kind", async () => {
		const dir = makeRepo({ "a.ts": "// TODO one\n// FIXME two\n" });

		expect((await scanTodos(dir, { kind: "TODO" })).items.map((item) => item.text)).toEqual(["one"]);
		expect((await scanTodos(dir, { kind: "FIXME" })).items.map((item) => item.text)).toEqual(["two"]);
	});

	it("skips .git, node_modules and dist", async () => {
		const dir = makeRepo({
			".git/hooks/x": "# TODO git\n",
			"node_modules/pkg/index.js": "// TODO dependency\n",
			"dist/out.js": "// TODO built\n",
			"src/a.ts": "// TODO keep\n",
		});

		const result = await scanTodos(dir);

		expect(result.items.map((item) => item.file)).toEqual(["src/a.ts"]);
	});

	it("skips binary files", async () => {
		const dir = makeRepo({
			"blob.bin": Buffer.concat([Buffer.from("// TODO hidden\n"), Buffer.from([0, 1, 2, 3])]),
			"a.ts": "// TODO text\n",
		});

		const result = await scanTodos(dir);

		expect(result.items.map((item) => item.file)).toEqual(["a.ts"]);
	});

	it("skips files over the size limit", async () => {
		const dir = makeRepo({
			"big.ts": `// TODO big\n${"x".repeat(2048)}\n`,
			"a.ts": "// TODO small\n",
		});

		const result = await scanTodos(dir, { maxFileSize: "1K" });

		expect(result.items.map((item) => item.file)).toEqual(["a.ts"]);
	});

	it("reports when the cap is hit", async () => {
		const dir = makeRepo({ "a.ts": "// TODO 1\n// TODO 2\n// TODO 3\n" });

		const capped = await scanTodos(dir, { limit: 2 });
		const exact = await scanTodos(dir, { limit: 3 });

		expect(capped.items.map((item) => item.text)).toEqual(["1", "2"]);
		expect(capped.capped).toBe(true);
		expect(exact.items).toHaveLength(3);
		expect(exact.capped).toBe(false);
	});

	it("returns nothing for an empty repository", async () => {
		const dir = makeRepo({});

		expect(await scanTodos(dir)).toEqual({ items: [], capped: false });
	});
});
