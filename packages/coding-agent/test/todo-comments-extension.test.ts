import { describe, expect, test, vi } from "vitest";
import todoCommentsExtension, { formatTodoComments, parseTodoMatches } from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext, RegisteredCommand } from "../src/core/extensions/index.ts";

interface ExecOutcome {
	stdout: string;
	stderr: string;
	code: number;
}

function createHarness(outcome: ExecOutcome) {
	const exec = vi.fn(async () => ({ ...outcome, killed: false, truncated: false }));
	const registerCommand = vi.fn();
	const api = { registerCommand, exec } as unknown as ExtensionAPI;
	todoCommentsExtension(api);

	const notify = vi.fn();
	const ctx = { cwd: "/repo", ui: { notify } } as unknown as ExtensionCommandContext;
	const [name, options] = registerCommand.mock.calls[0] as [
		string,
		Pick<RegisteredCommand, "handler" | "description">,
	];
	return { name, options, exec, notify, ctx };
}

describe("todo-comments example extension", () => {
	test("registers a command named todos", () => {
		const { name, options } = createHarness({ stdout: "", stderr: "", code: 1 });
		expect(name).toBe("todos");
		expect(options.description).toBe("List TODO and FIXME comments in the repository");
	});

	describe("parseTodoMatches", () => {
		test("parses TODO and FIXME lines", () => {
			const stdout = ["src/a.ts:3:// TODO: wire this up", "src/b.ts:10:\t# FIXME handle empty input", ""].join("\n");
			expect(parseTodoMatches(stdout)).toEqual([
				{ file: "src/a.ts", line: 3, kind: "TODO", text: "// TODO: wire this up" },
				{ file: "src/b.ts", line: 10, kind: "FIXME", text: "# FIXME handle empty input" },
			]);
		});

		test("keeps colons in the text", () => {
			const [item] = parseTodoMatches("src/a.ts:7:const x = { a: 1 }; // TODO: fix key:value 12:30");
			expect(item.file).toBe("src/a.ts");
			expect(item.line).toBe(7);
			expect(item.text).toBe("const x = { a: 1 }; // TODO: fix key:value 12:30");
		});

		test("ignores lines that do not match", () => {
			const stdout = ["not a grep line", "src/a.ts:3:no marker here", "src/a.ts:x:// TODO bad line number"].join(
				"\n",
			);
			expect(parseTodoMatches(stdout)).toEqual([]);
		});
	});

	describe("formatTodoComments", () => {
		test("groups entries by file", () => {
			const output = formatTodoComments(
				[
					{ file: "a.ts", line: 1, kind: "TODO", text: "one" },
					{ file: "b.ts", line: 2, kind: "FIXME", text: "two" },
					{ file: "a.ts", line: 5, kind: "FIXME", text: "three" },
				],
				50,
			);
			expect(output).toBe(["a.ts:1 TODO one", "a.ts:5 FIXME three", "b.ts:2 FIXME two"].join("\n"));
		});

		test("truncates over the limit and appends the remaining count", () => {
			const items = Array.from({ length: 5 }, (_, i) => ({
				file: "a.ts",
				line: i + 1,
				kind: "TODO" as const,
				text: `item ${i + 1}`,
			}));
			const lines = formatTodoComments(items, 2).split("\n");
			expect(lines).toEqual(["a.ts:1 TODO item 1", "a.ts:2 TODO item 2", "... 3 more"]);
		});
	});

	test("handler passes cwd and the git grep arguments to exec", async () => {
		const { options, exec, notify, ctx } = createHarness({ stdout: "a.ts:1:// TODO x\n", stderr: "", code: 0 });
		await options.handler("", ctx);
		expect(exec).toHaveBeenCalledWith("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"], { cwd: "/repo" });
		expect(notify).toHaveBeenCalledWith("a.ts:1 TODO // TODO x", "info");
	});

	test("handler filters by the pattern argument", async () => {
		const stdout = "a.ts:1:// TODO alpha\nb.ts:2:// FIXME beta\n";
		const { options, notify, ctx } = createHarness({ stdout, stderr: "", code: 0 });
		await options.handler(" BETA ", ctx);
		expect(notify).toHaveBeenCalledWith("b.ts:2 FIXME // FIXME beta", "info");
	});

	test("no matches gives an info notification", async () => {
		const { options, notify, ctx } = createHarness({ stdout: "", stderr: "", code: 1 });
		await options.handler("", ctx);
		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});

	test("a pattern that filters out every match gives an info notification", async () => {
		const { options, notify, ctx } = createHarness({ stdout: "a.ts:1:// TODO alpha\n", stderr: "", code: 0 });
		await options.handler("zzz", ctx);
		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});

	test("an exec failure gives an error notification with stderr", async () => {
		const stderr = "fatal: not a git repository (or any of the parent directories): .git\n";
		const { options, notify, ctx } = createHarness({ stdout: "", stderr, code: 128 });
		await options.handler("", ctx);
		expect(notify).toHaveBeenCalledWith(stderr.trim(), "error");
	});

	test("an exec failure without stderr names the exit code", async () => {
		const { options, notify, ctx } = createHarness({ stdout: "", stderr: "", code: 2 });
		await options.handler("", ctx);
		expect(notify).toHaveBeenCalledWith("git grep exited with code 2", "error");
	});

	test("output over the cap is truncated with a more line", async () => {
		const stdout = Array.from({ length: 53 }, (_, i) => `a.ts:${i + 1}:// TODO item ${i + 1}`).join("\n");
		const { options, notify, ctx } = createHarness({ stdout, stderr: "", code: 0 });
		await options.handler("", ctx);
		const message = notify.mock.calls[0][0] as string;
		const lines = message.split("\n");
		expect(lines).toHaveLength(51);
		expect(lines[50]).toBe("... 3 more");
	});
});
