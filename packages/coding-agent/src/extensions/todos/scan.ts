// Finds TODO and FIXME comments in a project by running ripgrep, the same walker the grep tool uses.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ensureTool } from "../../utils/tools-manager.ts";

export type TodoKind = "TODO" | "FIXME";

export interface TodoItem {
	/** Path relative to the scanned directory, with `/` separators. */
	file: string;
	/** 1-based line number. */
	line: number;
	kind: TodoKind;
	/** Comment text after the keyword. May be empty. */
	text: string;
}

export interface ScanTodosOptions {
	/** Only report this kind. Default: both. */
	kind?: TodoKind;
	/** Maximum number of items to return. Default: 200. */
	limit?: number;
	/** Skip files larger than this, in ripgrep size syntax. Default: "1M". */
	maxFileSize?: string;
}

export interface ScanTodosResult {
	/** Items sorted by file, then line, at most `limit`. */
	items: TodoItem[];
	/** True when more items exist than `limit` allowed. */
	capped: boolean;
}

/** Ripgrep JSON "match" event, read at the process boundary. Text that is not UTF-8 arrives base64-encoded in `bytes`. */
interface RgText {
	text?: string;
	bytes?: string;
}

interface RgMatchEvent {
	type: string;
	data?: {
		path?: RgText;
		line_number?: number;
		lines?: RgText;
		submatches?: Array<{ start: number }>;
	};
}

const DEFAULT_LIMIT = 200;
const DEFAULT_MAX_FILE_SIZE = "1M";
const MAX_TEXT_LENGTH = 200;
const SKIPPED_DIRECTORIES = [".git", "node_modules", "dist"];

// A comment opener before the keyword: `//`, `/*`, `#`, `<!--`, `--`, or a leading `*`, `;` or `%`.
const COMMENT_OPENER = /\/\/|\/\*|#|<!--|--|^\s*[*;%]/;

/** Scan `cwd` for TODO and FIXME comments. Honors .gitignore like grep, and skips .git, node_modules, dist, binary and large files. */
export async function scanTodos(cwd: string, options: ScanTodosOptions = {}): Promise<ScanTodosResult> {
	const limit = Math.max(1, Math.floor(options.limit ?? DEFAULT_LIMIT));
	const rgPath = await ensureTool("rg");
	if (!rgPath) throw new Error("ripgrep (rg) is not available and could not be downloaded");

	const pattern = options.kind ? `\\b${options.kind}\\b` : "\\b(?:TODO|FIXME)\\b";
	// --no-config: results must not depend on ambient user config such as RIPGREP_CONFIG_PATH.
	// rg skips binary files when it searches a directory.
	const args = ["--no-config", "--json", "--hidden", "--max-filesize", options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE];
	for (const directory of SKIPPED_DIRECTORIES) args.push("--glob", `!${directory}`);
	args.push("--", pattern, ".");

	const items = await runRipgrep(rgPath, args, cwd);
	items.sort(compareItems);
	return { items: items.slice(0, limit), capped: items.length > limit };
}

function runRipgrep(rgPath: string, args: string[], cwd: string): Promise<TodoItem[]> {
	return new Promise((resolve, reject) => {
		const child = spawn(rgPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
		const lines = createInterface({ input: child.stdout });
		const items: TodoItem[] = [];
		let stderr = "";

		child.stderr.on("data", (chunk) => {
			stderr += chunk.toString();
		});
		lines.on("line", (line) => {
			const item = parseMatchLine(line);
			if (item) items.push(item);
		});
		child.on("error", (error) => {
			lines.close();
			reject(new Error(`Failed to run ripgrep: ${error.message}`));
		});
		child.on("close", (code) => {
			lines.close();
			// Exit code 1 means no matches. Ripgrep also exits 2 when it could only read some files.
			if (code !== 0 && code !== 1 && items.length === 0) {
				reject(new Error(stderr.trim() || `ripgrep exited with code ${code}`));
				return;
			}
			resolve(items);
		});
	});
}

function parseMatchLine(line: string): TodoItem | undefined {
	if (!line.trim()) return undefined;
	let event: RgMatchEvent;
	try {
		event = JSON.parse(line) as RgMatchEvent;
	} catch {
		return undefined;
	}
	const data = event.data;
	if (event.type !== "match" || !data || data.line_number === undefined) return undefined;
	const file = decodeText(data.path).replace(/^\.\//, "").replace(/\\/g, "/");
	const source = decodeText(data.lines);
	// `start` is a byte offset into the line, so measure the prefix in bytes.
	const start = data.submatches?.[0]?.start;
	if (!file || start === undefined) return undefined;
	const bytes = Buffer.from(source, "utf-8");
	const before = bytes.subarray(0, start).toString("utf-8");
	if (!COMMENT_OPENER.test(before)) return undefined;
	const rest = bytes.subarray(start).toString("utf-8");
	const kind: TodoKind = rest.startsWith("FIXME") ? "FIXME" : "TODO";
	const text = rest
		.slice(kind.length)
		.replace(/^[:\s-]+/, "")
		.replace(/\s*(?:\*\/|-->)?\s*$/, "")
		.slice(0, MAX_TEXT_LENGTH);
	return { file, line: data.line_number, kind, text };
}

function decodeText(data: RgText | undefined): string {
	if (data?.text !== undefined) return data.text;
	if (data?.bytes !== undefined) return Buffer.from(data.bytes, "base64").toString("utf-8");
	return "";
}

function compareItems(a: TodoItem, b: TodoItem): number {
	if (a.file !== b.file) return a.file < b.file ? -1 : 1;
	return a.line - b.line;
}
