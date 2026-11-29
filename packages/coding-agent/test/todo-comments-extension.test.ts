import { describe, expect, it, vi } from "vitest";
import todoComments from "../examples/extensions/todo-comments.ts";
import type { ExecResult, ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type TodosHandler = (args: string, ctx: ExtensionCommandContext) => Promise<void>;

interface RegisteredOptions {
	description?: string;
	handler: TodosHandler;
}

const GREP_ARGS = ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"];

function result(overrides: Partial<ExecResult>): ExecResult {
	return { stdout: "", stderr: "", code: 0, killed: false, truncated: false, ...overrides };
}

function setup(execResult: ExecResult, cwd = "/repo") {
	const registered = new Map<string, RegisteredOptions>();
	const registerCommand = vi.fn((name: string, options: RegisteredOptions) => {
		registered.set(name, options);
	});
	const exec = vi.fn<ExtensionAPI["exec"]>().mockResolvedValue(execResult);
	const api = { registerCommand, exec } as unknown as ExtensionAPI;

	todoComments(api);

	const notify = vi.fn();
	const ctx = { cwd, ui: { notify } } as unknown as ExtensionCommandContext;

	async function run(args = "") {
		await registered.get("todos")!.handler(args, ctx);
	}

	return { registered, registerCommand, exec, notify, run };
}

describe("todo-comments example extension", () => {
	it("registers the todos command", () => {
		const { registered, registerCommand } = setup(result({}));

		expect(registerCommand).toHaveBeenCalledTimes(1);
		expect(registered.get("todos")?.description).toBe("List TODO and FIXME comments in the repository");
	});

	it("formats matches as file:line [kind] text", async () => {
		const stdout = [
			"src/a.ts:12:\t// TODO: handle errors",
			"src/b.ts:3:# FIXME broken: colon in text",
			"binary-ish line without a match",
		].join("\n");
		const { run, notify } = setup(result({ stdout }));

		await run();

		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith(
			[
				"2 TODO/FIXME comment(s):",
				"src/a.ts:12 [TODO] // TODO: handle errors",
				"src/b.ts:3 [FIXME] # FIXME broken: colon in text",
			].join("\n"),
			"info",
		);
	});

	it("filters by kind", async () => {
		const stdout = ["a.ts:1:// TODO one", "b.ts:2:// FIXME two", "c.ts:3:// TODO three"].join("\n");

		const todoRun = setup(result({ stdout }));
		await todoRun.run("todo");
		const todoText = todoRun.notify.mock.calls[0][0] as string;
		expect(todoText).toContain("a.ts:1 [TODO]");
		expect(todoText).toContain("c.ts:3 [TODO]");
		expect(todoText).not.toContain("[FIXME]");

		const fixmeRun = setup(result({ stdout }));
		await fixmeRun.run(" FIXME ");
		const fixmeText = fixmeRun.notify.mock.calls[0][0] as string;
		expect(fixmeText).toContain("b.ts:2 [FIXME]");
		expect(fixmeText).not.toContain("[TODO]");
	});

	it("reports no matches when the filter excludes everything", async () => {
		const { run, notify } = setup(result({ stdout: "a.ts:1:// TODO one\n" }));

		await run("fixme");

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});

	it("rejects an unknown argument without running git", async () => {
		const { run, notify, exec } = setup(result({}));

		await run("bug");

		expect(exec).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith("Usage: /todos [todo|fixme]", "error");
	});

	it("caps the output at 50 entries and reports the rest", async () => {
		const stdout = Array.from({ length: 53 }, (_, i) => `f.ts:${i + 1}:// TODO item ${i + 1}`).join("\n");
		const { run, notify } = setup(result({ stdout }));

		await run();

		const text = notify.mock.calls[0][0] as string;
		const lines = text.split("\n");
		expect(lines[0]).toBe("53 TODO/FIXME comment(s):");
		expect(lines).toHaveLength(1 + 50 + 1);
		expect(lines[50]).toBe("f.ts:50 [TODO] // TODO item 50");
		expect(lines[51]).toBe("... 3 more");
		expect(text).not.toContain("item 51");
	});

	it("reports no matches for git grep exit code 1 with empty stderr", async () => {
		const { run, notify } = setup(result({ code: 1 }));

		await run();

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
	});

	it("reports an error when git grep fails", async () => {
		const { run, notify } = setup(result({ code: 128, stderr: "fatal: not a git repository\n" }));

		await run();

		expect(notify).toHaveBeenCalledWith("Failed to search for TODO comments: fatal: not a git repository", "error");
	});

	it("reports an error when git grep exits 1 with stderr output", async () => {
		const { run, notify } = setup(result({ code: 1, stderr: "boom" }));

		await run();

		expect(notify).toHaveBeenCalledWith("Failed to search for TODO comments: boom", "error");
	});

	it("runs git grep with the expected arguments in the context cwd", async () => {
		const { run, exec } = setup(result({}), "/some/project");

		await run();

		expect(exec).toHaveBeenCalledTimes(1);
		expect(exec).toHaveBeenCalledWith("git", GREP_ARGS, { cwd: "/some/project" });
	});
});
