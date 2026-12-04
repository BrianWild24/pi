import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecResult } from "../src/core/exec.ts";
import { scanTodos } from "../src/extensions/todos/scan.ts";

describe("scanTodos", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-todos-"));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	function write(path: string, content: string | Buffer): void {
		const full = join(dir, path);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, content);
	}

	it("finds TODO and FIXME comments with line numbers, sorted by file then line", async () => {
		write("b.ts", "const a = 1;\n// FIXME: broken\n");
		write("a.py", "x = 1\ny = 2  # TODO(sam) handle y\n# FIXME later\n");
		write("src/c.ts", "/* TODO: wrap */\n * FIXME inside block\n");

		const scan = await scanTodos(dir);

		expect(scan.truncated).toBe(false);
		expect(scan.hits).toEqual([
			{ file: "a.py", line: 2, kind: "TODO", text: "(sam) handle y" },
			{ file: "a.py", line: 3, kind: "FIXME", text: "later" },
			{ file: "b.ts", line: 2, kind: "FIXME", text: "broken" },
			{ file: "src/c.ts", line: 1, kind: "TODO", text: "wrap" },
			{ file: "src/c.ts", line: 2, kind: "FIXME", text: "inside block" },
		]);
	});

	it("ignores keywords outside comments and inside longer words", async () => {
		write("a.ts", 'const todo = "TODO";\nconst TODOS = 1;\n// TODOS are not hits\n// see TODO_LIST\n');

		expect((await scanTodos(dir)).hits).toEqual([]);
	});

	it("skips .git, node_modules and dist", async () => {
		write(".git/hooks/x", "# TODO git\n");
		write("node_modules/pkg/index.js", "// TODO dep\n");
		write("dist/out.js", "// TODO built\n");
		write("src/dist-like.ts", "// TODO kept\n");

		const scan = await scanTodos(dir);

		expect(scan.hits.map((hit) => hit.file)).toEqual(["src/dist-like.ts"]);
	});

	it("skips binary files", async () => {
		write("image.bin", Buffer.concat([Buffer.from("// TODO in binary\n"), Buffer.from([0, 1, 2])]));
		write("text.txt", "# FIXME text\n");

		expect((await scanTodos(dir)).hits.map((hit) => hit.file)).toEqual(["text.txt"]);
	});

	it("caps the hits and reports truncation", async () => {
		write("a.ts", "// TODO 1\n// TODO 2\n// TODO 3\n");
		write("b.ts", "// TODO 4\n");

		const scan = await scanTodos(dir, { maxHits: 2 });

		expect(scan.hits.map((hit) => hit.text)).toEqual(["1", "2"]);
		expect(scan.truncated).toBe(true);
	});

	it("does not report truncation when the hits exactly fill the cap", async () => {
		write("a.ts", "// TODO 1\n// TODO 2\n");

		const scan = await scanTodos(dir, { maxHits: 2 });

		expect(scan.hits).toHaveLength(2);
		expect(scan.truncated).toBe(false);
	});

	it("skips files over the size limit and reports truncation", async () => {
		write("big.ts", `// TODO big\n${"x".repeat(100)}`);
		write("small.ts", "// TODO small\n");

		const scan = await scanTodos(dir, { maxFileBytes: 50 });

		expect(scan.hits.map((hit) => hit.file)).toEqual(["small.ts"]);
		expect(scan.truncated).toBe(true);
	});

	it("returns nothing for an empty directory", async () => {
		expect(await scanTodos(dir)).toEqual({ hits: [], truncated: false });
	});

	it("uses git ls-files when exec succeeds", async () => {
		write("tracked.ts", "// TODO tracked\n");
		write("untracked.ts", "// TODO untracked\n");
		const result: ExecResult = {
			stdout: "tracked.ts\0node_modules/x.js\0gone.ts\0",
			stderr: "",
			code: 0,
			killed: false,
			truncated: false,
		};
		const exec = vi.fn(async () => result);

		const scan = await scanTodos(dir, { exec });

		expect(exec).toHaveBeenCalledWith("git", expect.arrayContaining(["ls-files"]), { cwd: dir });
		expect(scan.hits.map((hit) => hit.file)).toEqual(["tracked.ts"]);
	});

	it("walks the directory when git fails", async () => {
		write("a.ts", "// TODO walked\n");
		const exec = vi.fn(async () => ({
			stdout: "",
			stderr: "not a git repository",
			code: 128,
			killed: false,
			truncated: false,
		}));

		const scan = await scanTodos(dir, { exec });

		expect(scan.hits.map((hit) => hit.file)).toEqual(["a.ts"]);
	});
});
