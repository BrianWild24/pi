import { describe, expect, it, vi } from "vitest";
import todoCommentsExtension from "../examples/extensions/todo-comments.ts";
import type {
	ExecResult,
	ExtensionAPI,
	ExtensionCommandContext,
	RegisteredCommand,
} from "../src/core/extensions/index.ts";

type CommandHandler = RegisteredCommand["handler"];

function result(overrides: Partial<ExecResult>): ExecResult {
	return { stdout: "", stderr: "", code: 0, killed: false, truncated: false, ...overrides };
}

function setup(execResult: ExecResult, hasUI = true) {
	let handler: CommandHandler | undefined;
	let registered: Omit<RegisteredCommand, "name" | "sourceInfo"> | undefined;
	const exec = vi.fn<ExtensionAPI["exec"]>().mockResolvedValue(execResult);
	const registerCommand = vi.fn((name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">) => {
		if (name === "todos") {
			registered = options;
			handler = options.handler;
		}
	});

	todoCommentsExtension({ registerCommand, exec } as unknown as ExtensionAPI);

	const select = vi.fn().mockResolvedValue(undefined);
	const notify = vi.fn();
	const ctx = { cwd: "/repo", hasUI, ui: { select, notify } } as unknown as ExtensionCommandContext;

	return {
		exec,
		select,
		notify,
		registered,
		run: (args = "") => handler!(args, ctx),
	};
}

describe("todo-comments example extension", () => {
	it("registers /todos and runs git grep in the context cwd", async () => {
		const { exec, run, registered } = setup(result({ code: 1 }));
		await run();

		expect(registered?.description).toBe("List TODO and FIXME comments in the repository");
		expect(exec).toHaveBeenCalledWith("git", ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"], { cwd: "/repo" });
	});

	it("parses multiple matches into select items", async () => {
		const stdout = ["src/a.ts:12:\t// TODO: add retries", "src/b.ts:7:  /* FIXME handle empty input */", ""].join(
			"\n",
		);
		const { run, select, notify } = setup(result({ stdout }));
		await run();

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments (2)", [
			"src/a.ts:12 TODO // TODO: add retries",
			"src/b.ts:7 FIXME /* FIXME handle empty input */",
		]);
		expect(notify).not.toHaveBeenCalled();
	});

	it("notifies info when git grep finds nothing", async () => {
		const { run, select, notify } = setup(result({ code: 1 }));
		await run();

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	it("notifies an error with stderr on other git failures", async () => {
		const { run, select, notify } = setup(
			result({ code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\n" }),
		);
		await run();

		expect(notify).toHaveBeenCalledTimes(1);
		const [message, type] = notify.mock.calls[0];
		expect(type).toBe("error");
		expect(message).toContain("fatal: not a git repository");
		expect(select).not.toHaveBeenCalled();
	});

	it("filters by kind with the fixme argument", async () => {
		const stdout = ["a.ts:1:// TODO one", "b.ts:2:// FIXME two", "c.ts:3:// TODO three"].join("\n");
		const { run, select } = setup(result({ stdout }));
		await run("fixme");

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments (1)", ["b.ts:2 FIXME // FIXME two"]);
	});

	it("rejects an unknown filter without running git", async () => {
		const { run, exec, notify } = setup(result({}));
		await run("bug");

		expect(exec).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith('Unknown filter "bug". Use "todo" or "fixme".', "error");
	});

	it("completes the filter arguments", () => {
		const { registered } = setup(result({}));

		expect(registered?.getArgumentCompletions?.("f")).toEqual([{ value: "fixme", label: "fixme" }]);
		expect(registered?.getArgumentCompletions?.("x")).toBeNull();
	});

	it("truncates long text", async () => {
		const stdout = `a.ts:1:// TODO ${"x".repeat(300)}`;
		const { run, select } = setup(result({ stdout }));
		await run();

		const items = select.mock.calls[0][1] as string[];
		const text = items[0].slice("a.ts:1 TODO ".length);
		expect(text.length).toBe(100);
		expect(text.endsWith("...")).toBe(true);
	});

	it("preserves colons inside the matched text", async () => {
		const stdout = "src/c.ts:3:const url = 'http://x:80'; // TODO: fix a:b:c";
		const { run, select } = setup(result({ stdout }));
		await run();

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments (1)", [
			"src/c.ts:3 TODO const url = 'http://x:80'; // TODO: fix a:b:c",
		]);
	});

	it("only notifies a summary without UI", async () => {
		const stdout = ["a.ts:1:// TODO one", "b.ts:2:// FIXME two", "c.ts:3:// TODO three"].join("\n");
		const { run, select, notify } = setup(result({ stdout }), false);
		await run();

		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith("Found 3 comments (2 TODO, 1 FIXME)", "info");
	});
});
