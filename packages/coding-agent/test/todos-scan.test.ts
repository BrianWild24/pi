import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_TODO_MATCHES, scanTodos } from "../src/extensions/todos/scan.ts";

describe("scanTodos", () => {
	const dirs: string[] = [];

	afterEach(() => {
		while (dirs.length > 0) rmSync(dirs.pop() ?? "", { recursive: true, force: true });
	});

	function project(files: Record<string, string | Buffer>): string {
		const root = mkdtempSync(join(tmpdir(), "pi-todos-scan-"));
		dirs.push(root);
		for (const [path, content] of Object.entries(files)) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			writeFileSync(join(root, path), content);
		}
		return root;
	}

	it("finds TODO and FIXME comments with file, line, kind and text", async () => {
		const root = project({
			"a.ts": "const x = 1;\n// TODO: handle errors\nfoo(); /* FIXME broken */\n",
			"b.py": "# TODO(alice) write docs\n",
		});
		expect(await scanTodos(root)).toEqual([
			{ file: "a.ts", line: 2, kind: "TODO", text: "handle errors" },
			{ file: "a.ts", line: 3, kind: "FIXME", text: "broken" },
			{ file: "b.py", line: 1, kind: "TODO", text: "(alice) write docs" },
		]);
	});

	it("matches whole words in comments only", async () => {
		const root = project({
			"a.ts": [
				"// TODOS are tracked elsewhere",
				"// MYTODO and FIXMEs",
				"const TODO = 1;",
				"// see TODO_LIST",
				"// fixme lowercase",
				"// real TODO here",
			].join("\n"),
		});
		expect(await scanTodos(root)).toEqual([{ file: "a.ts", line: 6, kind: "TODO", text: "here" }]);
	});

	it("skips ignored directories and binary files", async () => {
		const root = project({
			"src/a.ts": "// TODO keep\n",
			".git/hooks/x": "# TODO git\n",
			"node_modules/pkg/index.js": "// TODO dep\n",
			"dist/out.js": "// TODO built\n",
			"packages/x/node_modules/y.js": "// TODO nested\n",
			"image.bin": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("// TODO binary\n")]),
		});
		expect((await scanTodos(root)).map((match) => match.file)).toEqual(["src/a.ts"]);
	});

	it("skips files over the size limit", async () => {
		const root = project({ "big.txt": `// TODO big\n${"x".repeat(1024 * 1024)}`, "small.txt": "// TODO small\n" });
		expect((await scanTodos(root)).map((match) => match.file)).toEqual(["small.txt"]);
	});

	it("caps the number of results", async () => {
		const lines = Array.from({ length: MAX_TODO_MATCHES + 50 }, (_, index) => `// TODO item ${index}`);
		const root = project({ "many.ts": lines.join("\n") });
		const matches = await scanTodos(root);
		expect(matches).toHaveLength(MAX_TODO_MATCHES);
		expect(matches[0]?.line).toBe(1);
	});

	it("sorts by file, then by line", async () => {
		const root = project({
			"z.ts": "// TODO z\n",
			"b/two.ts": "\n// FIXME two\n// TODO one\n",
			"a.ts": "// TODO a\n",
		});
		expect((await scanTodos(root)).map((match) => `${match.file}:${match.line}`)).toEqual([
			"a.ts:1",
			"b/two.ts:2",
			"b/two.ts:3",
			"z.ts:1",
		]);
	});

	it("returns nothing for a project without comments", async () => {
		expect(await scanTodos(project({ "a.ts": "const x = 1;\n" }))).toEqual([]);
	});
});
