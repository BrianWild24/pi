import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import todoCommentsExtension from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type CommandHandler = (args: string, ctx: ExtensionCommandContext) => Promise<void>;

describe("todo-comments example extension", () => {
	let tempDir: string;
	let handler: CommandHandler;
	let notify: ReturnType<typeof vi.fn>;
	let registerCommand: ReturnType<typeof vi.fn>;

	function writeFile(relativePath: string, content: string | Buffer): void {
		const fullPath = path.join(tempDir, relativePath);
		fs.mkdirSync(path.dirname(fullPath), { recursive: true });
		fs.writeFileSync(fullPath, content);
	}

	function run(args = ""): Promise<void> {
		const ctx = { cwd: tempDir, ui: { notify } } as unknown as ExtensionCommandContext;
		return handler(args, ctx);
	}

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "todo-comments-"));
		notify = vi.fn();
		registerCommand = vi.fn();
		todoCommentsExtension({ registerCommand } as unknown as ExtensionAPI);
		expect(registerCommand).toHaveBeenCalledTimes(1);
		const [name, options] = registerCommand.mock.calls[0] as [string, { handler: CommandHandler }];
		expect(name).toBe("todos");
		handler = options.handler;
	});

	afterEach(() => {
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test("finds TODO and FIXME with the correct path and line", async () => {
		writeFile("src/a.ts", "const a = 1;\n// TODO: first thing\nconst b = 2;\n// FIXME(bob) broken\n");
		writeFile("b.ts", "// TODO write docs\n");

		await run();

		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith(
			[
				"Found 3 TODO or FIXME comments:",
				"b.ts:1 TODO write docs",
				`${path.join("src", "a.ts")}:2 TODO first thing`,
				`${path.join("src", "a.ts")}:4 FIXME bob) broken`,
			].join("\n"),
			"info",
		);
	});

	test("ignores node_modules and .git", async () => {
		writeFile("node_modules/pkg/index.js", "// TODO hidden\n");
		writeFile(".git/info.txt", "TODO hidden\n");
		writeFile("keep.ts", "// FIXME visible\n");

		await run();

		expect(notify).toHaveBeenCalledWith("Found 1 TODO or FIXME comment:\nkeep.ts:1 FIXME visible", "info");
	});

	test("ignores binary files", async () => {
		writeFile("image.bin", Buffer.from("TODO binary\0\0data", "utf8"));
		writeFile("text.txt", "TODO text\n");

		await run();

		expect(notify).toHaveBeenCalledWith("Found 1 TODO or FIXME comment:\ntext.txt:1 TODO text", "info");
	});

	test("honors a path argument", async () => {
		writeFile("src/a.ts", "// TODO in src\n");
		writeFile("other/b.ts", "// TODO in other\n");

		await run(" src ");

		expect(notify).toHaveBeenCalledWith(
			`Found 1 TODO or FIXME comment:\n${path.join("src", "a.ts")}:1 TODO in src`,
			"info",
		);
	});

	test("reports the empty case", async () => {
		writeFile("a.ts", "const a = 1;\n");

		await run();

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});

	test("reports a missing path as an error", async () => {
		await run("missing");

		expect(notify).toHaveBeenCalledWith("Path not found: missing", "error");
	});

	test("applies the entry cap", async () => {
		const lines = Array.from({ length: 205 }, (_, index) => `// TODO item ${index}`);
		writeFile("many.ts", `${lines.join("\n")}\n`);

		await run();

		expect(notify).toHaveBeenCalledTimes(1);
		const [text, level] = notify.mock.calls[0] as [string, string];
		expect(level).toBe("info");
		const reportLines = text.split("\n");
		expect(reportLines[0]).toBe("Found 205 TODO or FIXME comments:");
		expect(reportLines).toHaveLength(1 + 200 + 1);
		expect(reportLines[1]).toBe("many.ts:1 TODO item 0");
		expect(reportLines[200]).toBe("many.ts:200 TODO item 199");
		expect(reportLines[201]).toBe("... 5 more omitted");
	});
});
