import { describe, expect, test, vi } from "vitest";
import todoCommentsExtension, { parseTodoComments } from "../examples/extensions/todo-comments.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "../src/core/extensions/index.ts";

type CommandHandler = (args: string, ctx: ExtensionCommandContext) => Promise<void>;

interface ExecResultStub {
	stdout: string;
	stderr: string;
	code: number;
	killed: boolean;
	truncated: boolean;
}

const GREP_OUTPUT = [
	"src/a.ts:12:// TODO: handle a:b case",
	"src/b.ts:3:\t/* FIXME broken */",
	"docs/c.md:7:- TODO write docs",
].join("\n");

function execResult(code: number, stdout = "", stderr = ""): ExecResultStub {
	return { stdout, stderr, code, killed: false, truncated: false };
}

function setup(result: ExecResultStub) {
	let name: string | undefined;
	let command: { handler: CommandHandler; getArgumentCompletions?: (prefix: string) => unknown } | undefined;
	const exec = vi.fn(async () => result);
	const api = {
		registerCommand: (commandName: string, options: NonNullable<typeof command>) => {
			name = commandName;
			command = options;
		},
		exec,
	} as unknown as ExtensionAPI;

	todoCommentsExtension(api);
	if (!command) throw new Error("command was not registered");

	const notify = vi.fn();
	const select = vi.fn(async () => undefined);
	const createContext = (hasUI: boolean): ExtensionCommandContext =>
		({
			mode: hasUI ? "tui" : "print",
			hasUI,
			ui: { notify, select },
			cwd: "/repo",
		}) as unknown as ExtensionCommandContext;

	return { name, command, exec, notify, select, createContext };
}

describe("parseTodoComments", () => {
	test("parses multiple matches and distinguishes TODO from FIXME", () => {
		expect(parseTodoComments(GREP_OUTPUT)).toEqual([
			{ file: "src/a.ts", line: 12, kind: "TODO", text: "handle a:b case" },
			{ file: "src/b.ts", line: 3, kind: "FIXME", text: "broken */" },
			{ file: "docs/c.md", line: 7, kind: "TODO", text: "write docs" },
		]);
	});

	test("keeps colons inside the text", () => {
		expect(parseTodoComments("a.ts:1:// TODO: see http://x.test:8080/y: now")).toEqual([
			{ file: "a.ts", line: 1, kind: "TODO", text: "see http://x.test:8080/y: now" },
		]);
	});

	test("skips empty and malformed lines", () => {
		expect(parseTodoComments("")).toEqual([]);
		expect(parseTodoComments("not a grep line\n\nfile.ts:xx:TODO nope")).toEqual([]);
	});
});

describe("todo-comments example extension", () => {
	test("registers the todos command", () => {
		const { name, command } = setup(execResult(0, GREP_OUTPUT));
		expect(name).toBe("todos");
		expect(command.getArgumentCompletions?.("f")).toEqual([{ value: "fixme", label: "fixme" }]);
		expect(command.getArgumentCompletions?.("x")).toBeNull();
	});

	test("runs git grep in the context cwd", async () => {
		const { command, exec, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("", createContext(true));
		expect(exec).toHaveBeenCalledWith("git", ["grep", "-nE", "\\b(TODO|FIXME)\\b"], { cwd: "/repo" });
	});

	test("notifies when nothing matches (exit code 1)", async () => {
		const { command, notify, select, createContext } = setup(execResult(1));
		await command.handler("", createContext(true));
		expect(notify).toHaveBeenCalledWith("No TODO or FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	test("notifies an error on other non-zero exit codes", async () => {
		const { command, notify, select, createContext } = setup(execResult(128, "", "fatal: not a git repository\n"));
		await command.handler("", createContext(true));
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0][0]).toContain("fatal: not a git repository");
		expect(notify.mock.calls[0][1]).toBe("error");
		expect(select).not.toHaveBeenCalled();
	});

	test("passes the formatted list to ctx.ui.select", async () => {
		const { command, notify, select, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("", createContext(true));
		expect(notify).not.toHaveBeenCalled();
		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", [
			"src/a.ts:12 TODO handle a:b case",
			"src/b.ts:3 FIXME broken */",
			"docs/c.md:7 TODO write docs",
		]);
	});

	test("the todo argument keeps only TODO comments", async () => {
		const { command, select, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("todo", createContext(true));
		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", [
			"src/a.ts:12 TODO handle a:b case",
			"docs/c.md:7 TODO write docs",
		]);
	});

	test("the fixme argument keeps only FIXME comments", async () => {
		const { command, select, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("FIXME", createContext(true));
		expect(select).toHaveBeenCalledWith("TODO/FIXME comments", ["src/b.ts:3 FIXME broken */"]);
	});

	test("notifies when the filter leaves no matches", async () => {
		const { command, notify, select, createContext } = setup(execResult(0, "a.ts:1:// TODO x"));
		await command.handler("fixme", createContext(true));
		expect(notify).toHaveBeenCalledWith("No FIXME comments found", "info");
		expect(select).not.toHaveBeenCalled();
	});

	test("rejects an unknown filter without running git", async () => {
		const { command, exec, notify, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("bogus", createContext(true));
		expect(exec).not.toHaveBeenCalled();
		expect(notify.mock.calls[0][1]).toBe("error");
	});

	test("caps the list at 200 items and says so in the title", async () => {
		const output = Array.from({ length: 250 }, (_, i) => `f.ts:${i + 1}:// TODO item ${i + 1}`).join("\n");
		const { command, select, createContext } = setup(execResult(0, output));
		await command.handler("", createContext(true));
		const [title, items] = select.mock.calls[0] as unknown as [string, string[]];
		expect(title).toBe("TODO/FIXME comments (showing first 200 of 250)");
		expect(items).toHaveLength(200);
	});

	test("without UI, sends the list as one notification and skips select", async () => {
		const { command, notify, select, createContext } = setup(execResult(0, GREP_OUTPUT));
		await command.handler("", createContext(false));
		expect(select).not.toHaveBeenCalled();
		expect(notify).toHaveBeenCalledWith(
			"src/a.ts:12 TODO handle a:b case\nsrc/b.ts:3 FIXME broken */\ndocs/c.md:7 TODO write docs",
			"info",
		);
	});
});
