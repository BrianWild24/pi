import { describe, expect, it, vi } from "vitest";
import todoComments from "../examples/extensions/todo-comments.ts";
import type { ExecResult, ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];

const GREP_ARGS = ["grep", "-n", "-I", "-E", "\\b(TODO|FIXME)\\b"];

function result(code: number, stdout = "", stderr = ""): ExecResult {
	return { stdout, stderr, code, killed: false, truncated: false };
}

function setup(execResult: ExecResult) {
	const commands = new Map<string, CommandOptions>();
	const exec = vi.fn<ExtensionAPI["exec"]>().mockResolvedValue(execResult);
	const api = {
		registerCommand: (name: string, options: CommandOptions) => {
			commands.set(name, options);
		},
		exec,
	} as unknown as ExtensionAPI;

	todoComments(api);

	const notify = vi.fn();
	const select = vi.fn();
	const ctx = { ui: { notify, select } } as unknown as ExtensionCommandContext;

	async function run(args = "") {
		await commands.get("todos")!.handler(args, ctx);
	}

	return { commands, exec, notify, select, run };
}

describe("todo-comments example extension", () => {
	it("registers the todos command", () => {
		const { commands } = setup(result(1));

		expect([...commands.keys()]).toEqual(["todos"]);
		expect(commands.get("todos")?.description).toBe("List TODO and FIXME comments in the repository");
	});

	it("runs git grep with the expected arguments", async () => {
		const { exec, run } = setup(result(1));

		await run();

		expect(exec).toHaveBeenCalledWith("git", GREP_ARGS);
	});

	it("notifies with info and shows no list when nothing matches", async () => {
		const { notify, select, run } = setup(result(1));

		await run();

		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	it("notifies with an error when git grep fails", async () => {
		const { notify, select, run } = setup(result(128, "", "fatal: not a git repository\n"));

		await run();

		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith("Could not list TODO comments: fatal: not a git repository", "error");
		expect(select).not.toHaveBeenCalled();
	});

	it("shows file:line items and keeps colons inside the text", async () => {
		const stdout = ["src/a.ts:12:\t// TODO: handle a:b case", "docs/b.md:3:FIXME  trailing  ", ""].join("\n");
		const { select, notify, run } = setup(result(0, stdout));

		await run();

		expect(notify).not.toHaveBeenCalled();
		expect(select).toHaveBeenCalledWith("TODO/FIXME comments (2)", [
			"src/a.ts:12  // TODO: handle a:b case",
			"docs/b.md:3  FIXME  trailing",
		]);
	});

	it("filters by kind, case-insensitively", async () => {
		const stdout = ["a.ts:1:// TODO one", "b.ts:2:// FIXME two", "c.ts:3:// todo and FIXME three"].join("\n");
		const { select, run } = setup(result(0, stdout));

		await run("FIXME");

		expect(select).toHaveBeenCalledWith("TODO/FIXME comments (2)", [
			"b.ts:2  // FIXME two",
			"c.ts:3  // todo and FIXME three",
		]);
	});

	it("notifies when the filter leaves no matches", async () => {
		const { select, notify, run } = setup(result(0, "a.ts:1:// TODO one"));

		await run("fixme");

		expect(notify).toHaveBeenCalledWith("No FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	it("reports an unknown argument as an error without running git", async () => {
		const { exec, notify, select, run } = setup(result(0, "a.ts:1:// TODO one"));

		await run("bogus");

		expect(notify).toHaveBeenCalledWith('Unknown argument "bogus". Use "todo" or "fixme".', "error");
		expect(exec).not.toHaveBeenCalled();
		expect(select).not.toHaveBeenCalled();
	});

	it("truncates the list at 200 items and says so in the title", async () => {
		const stdout = Array.from({ length: 250 }, (_, i) => `f.ts:${i + 1}:// TODO ${i + 1}`).join("\n");
		const { select, run } = setup(result(0, stdout));

		await run();

		const [title, items] = select.mock.calls[0] as [string, string[]];
		expect(title).toBe("TODO/FIXME comments (showing first 200 of 250)");
		expect(items).toHaveLength(200);
		expect(items[199]).toBe("f.ts:200  // TODO 200");
	});

	it("completes todo and fixme arguments", () => {
		const { commands } = setup(result(1));
		const complete = commands.get("todos")!.getArgumentCompletions!;

		expect(complete("f")).toEqual([{ value: "fixme", label: "fixme" }]);
		expect(complete("")).toHaveLength(2);
		expect(complete("x")).toBeNull();
	});
});
