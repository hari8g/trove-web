import { readFile, writeFile, mkdir, rm } from 'fs/promises';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { glob } from 'glob';
import { v4 as generateUuid } from 'uuid';
import { RiafService } from '@trove/riaf';
import type {
	BuiltinToolCallParams,
	BuiltinToolName,
	BuiltinToolResultType,
	LintErrorItem,
	RawToolParamsObj,
	TerminalResolveReason,
	TroveSettingsState,
	WorkspaceProfile,
} from '@trove/shared-types';
import { defaultGlobalSettings } from '@trove/shared-types';
import { applySearchReplaceBlocks, rewriteFileContents } from './file-edits.js';
import {
	computeDirectoryTree1Deep,
	DirectoryStrService,
	stringifyDirectoryTree1Deep,
} from './directory-str.js';
import {
	MAX_CHILDREN_URIs_PAGE,
	MAX_FILE_CHARS_PAGE,
	MAX_TERMINAL_BG_COMMAND_TIME,
	MAX_TERMINAL_CHARS,
	MAX_TERMINAL_COMMAND_TIME,
	SERVER_READY_OUTPUT_PATTERN,
	buildVerificationReminder,
	getTerminalInactiveTimeoutSeconds,
	isBackgroundShellCommand,
	isDevServerCommand,
	isPackageInstallCommand,
	packageInstallLooksSuccessful,
	stripBackgroundShellSuffix,
	terminalCommandLooksSuccessful,
} from './prompts.js';
import { removeAnsiEscapeCodes } from './string-utils.js';
import { logEditDiagnostic, pathForLog } from './agent-edit-diagnostics.js';

export type PtyManager = {
	runCommand: (
		command: string,
		cwd: string,
		terminalId: string,
		onOutput: (data: string) => void,
	) => Promise<{ exitCode: number; output: string }>;
	openPersistentTerminal: (cwd: string) => string;
	runPersistentCommand: (
		id: string,
		command: string,
		onOutput: (data: string) => void,
	) => Promise<void>;
	killTerminal: (id: string) => void;
};

type ValidateBuiltinParams = {
	[T in BuiltinToolName]: (p: RawToolParamsObj) => BuiltinToolCallParams[T];
};
type CallBuiltinTool = {
	[T in BuiltinToolName]: (
		p: BuiltinToolCallParams[T],
	) => Promise<{
		result: BuiltinToolResultType[T] | Promise<BuiltinToolResultType[T]>;
		interruptTool?: () => void;
	}>;
};
type BuiltinToolResultToString = {
	[T in BuiltinToolName]: (
		p: BuiltinToolCallParams[T],
		result: Awaited<BuiltinToolResultType[T]>,
	) => string;
};

const SEARCH_IGNORE = [
	'**/node_modules/**',
	'**/.git/**',
	'**/dist/**',
	'**/build/**',
	'**/out/**',
	'**/.next/**',
	'**/coverage/**',
];

const isFalsy = (u: unknown) => {
	return !u || u === 'null' || u === 'undefined';
};

const validateStr = (argName: string, value: unknown) => {
	if (value === null) throw new Error(`Invalid LLM output: ${argName} was null.`);
	if (typeof value !== 'string')
		throw new Error(
			`Invalid LLM output format: ${argName} must be a string, but its type is "${typeof value}". Full value: ${JSON.stringify(value)}.`,
		);
	return value;
};

const resolveWorkspacePath = (input: string, workspaceRoots: readonly string[]): string => {
	if (path.isAbsolute(input)) {
		return path.normalize(input);
	}
	if (workspaceRoots.length === 0) {
		throw new Error(
			`Invalid path "${input}": no workspace folder is mounted. Open a project folder first.`,
		);
	}

	let relative = input.replace(/\\/g, '/');
	for (const root of workspaceRoots) {
		const base = path.basename(root);
		if (relative === base || relative.startsWith(`${base}/`)) {
			relative = relative.slice(base.length).replace(/^\//, '');
			break;
		}
	}

	return path.resolve(workspaceRoots[0], relative);
};

const validatePath = (pathStr: unknown, workspaceRoots: readonly string[]) => {
	if (pathStr === null) throw new Error(`Invalid LLM output: uri was null.`);
	if (typeof pathStr !== 'string')
		throw new Error(
			`Invalid LLM output format: Provided uri must be a string, but it's a(n) ${typeof pathStr}. Full value: ${JSON.stringify(pathStr)}.`,
		);

	let normalized = pathStr.trim();
	if (normalized.startsWith('file://')) {
		try {
			normalized = fileURLToPath(normalized);
		} catch (e) {
			throw new Error(`Invalid path format: ${pathStr}. Error: ${e}`);
		}
	} else if (normalized.includes('://')) {
		throw new Error(`Invalid path format: ${pathStr}. Remote URIs are not supported.`);
	}

	if (!path.isAbsolute(normalized)) {
		normalized = resolveWorkspacePath(normalized, workspaceRoots);
	}

	return normalized;
};

/** Tool schemas expose `path`; legacy validators used `uri`. Accept both. */
const pathParamFromRaw = (params: RawToolParamsObj): unknown => params.path ?? params.uri;

const strParamFromRaw = (params: RawToolParamsObj, ...keys: string[]): unknown => {
	for (const key of keys) {
		const value = params[key];
		if (value !== undefined && value !== null) {
			return value;
		}
	}
	return undefined;
};

const sliceFileContents = (
	contents: string,
	startLine: number | null,
	endLine: number | null,
	pageNumber: number,
): { fileContents: string; totalFileLen: number; hasNextPage: boolean; totalNumLines: number } => {
	const contentLines = contents.split('\n');
	const totalNumLines = contentLines.length;

	let slice: string;
	if (startLine === null && endLine === null) {
		slice = contents;
	} else {
		const startLineNumber = startLine === null ? 1 : startLine;
		const endLineNumber = endLine === null ? totalNumLines : endLine;
		slice = contentLines.slice(startLineNumber - 1, endLineNumber).join('\n');
	}

	const fromIdx = MAX_FILE_CHARS_PAGE * (pageNumber - 1);
	const toIdx = MAX_FILE_CHARS_PAGE * pageNumber - 1;
	const fileContents = slice.slice(fromIdx, toIdx + 1);
	const hasNextPage = slice.length - 1 - toIdx >= 1;
	const totalFileLen = slice.length;
	return { fileContents, totalFileLen, hasNextPage, totalNumLines };
};

const validateOptionalPath = (pathStr: unknown, workspaceRoots: readonly string[]) => {
	if (isFalsy(pathStr)) return null;
	return validatePath(pathStr, workspaceRoots);
};

const validateOptionalStr = (argName: string, str: unknown) => {
	if (isFalsy(str)) return null;
	return validateStr(argName, str);
};

const validatePageNum = (pageNumberUnknown: unknown) => {
	if (!pageNumberUnknown) return 1;
	const parsedInt = Number.parseInt(pageNumberUnknown + '');
	if (!Number.isInteger(parsedInt))
		throw new Error(`Page number was not an integer: "${pageNumberUnknown}".`);
	if (parsedInt < 1)
		throw new Error(
			`Invalid LLM output format: Specified page number must be 1 or greater: "${pageNumberUnknown}".`,
		);
	return parsedInt;
};

const validateNumber = (numStr: unknown, opts: { default: number | null }) => {
	if (typeof numStr === 'number') return numStr;
	if (isFalsy(numStr)) return opts.default;

	if (typeof numStr === 'string') {
		const parsedInt = Number.parseInt(numStr + '');
		if (!Number.isInteger(parsedInt)) return opts.default;
		return parsedInt;
	}

	return opts.default;
};

const validateProposedTerminalId = (terminalIdUnknown: unknown) => {
	if (!terminalIdUnknown)
		throw new Error(`A value for terminalID must be specified, but the value was "${terminalIdUnknown}"`);
	const terminalId = terminalIdUnknown + '';
	return terminalId;
};

const validateBoolean = (b: unknown, opts: { default: boolean }) => {
	if (typeof b === 'string') {
		if (b === 'true') return true;
		if (b === 'false') return false;
	}
	if (typeof b === 'boolean') {
		return b;
	}
	return opts.default;
};

const checkIfIsFolder = (uriStr: string) => {
	uriStr = uriStr.trim();
	if (uriStr.endsWith('/') || uriStr.endsWith('\\')) return true;
	return false;
};

const trimTerminalOutput = (output: string): string => {
	let result = output;
	if (result.length > MAX_TERMINAL_CHARS) {
		const half = MAX_TERMINAL_CHARS / 2;
		result = result.slice(0, half) + '\n...\n' + result.slice(result.length - half);
	}
	return result;
};

export class ToolsService {
	public validateParams: ValidateBuiltinParams;
	public callTool: CallBuiltinTool;
	public stringOfResult: BuiltinToolResultToString;

	private _workspaceRoots: string[];

	get workspaceRoots(): readonly string[] {
		return this._workspaceRoots;
	}

	private readonly ptyManager: PtyManager;
	private readonly riafService: RiafService;
	private readonly directoryStrService: DirectoryStrService;
	private settings: Pick<TroveSettingsState, 'globalSettings'>;
	private readonly onApprovalRequired?:
		| ((toolName: BuiltinToolName, params: unknown) => Promise<boolean>)
		| undefined;
	private readonly onFileChanged?:
		| ((filePath: string, changeType: 'edit' | 'create' | 'delete') => void)
		| undefined;

	private persistentTerminalIds = new Set<string>();
	private cachedWorkspaceProfile: WorkspaceProfile | null = null;
	private fileContentCache = new Map<string, string>();
	private liveTerminalOutputHandler: ((command: string, output: string) => void) | null = null;

	setLiveTerminalOutputHandler(
		handler: ((command: string, output: string) => void) | null,
	): void {
		this.liveTerminalOutputHandler = handler;
	}

	constructor(opts: {
		ptyManager: PtyManager;
		riafService: RiafService;
		workspaceRoots: string[];
		directoryStrService?: DirectoryStrService;
		settings?: TroveSettingsState;
		onApprovalRequired?: (toolName: BuiltinToolName, params: unknown) => Promise<boolean>;
		onFileChanged?: (filePath: string, changeType: 'edit' | 'create' | 'delete') => void;
	}) {
		this.ptyManager = opts.ptyManager;
		this.riafService = opts.riafService;
		this._workspaceRoots = opts.workspaceRoots;
		this.directoryStrService =
			opts.directoryStrService ?? new DirectoryStrService(opts.workspaceRoots);
		this.settings = opts.settings ?? { globalSettings: defaultGlobalSettings };
		this.onApprovalRequired = opts.onApprovalRequired;
		this.onFileChanged = opts.onFileChanged;

		this.validateParams = {
			read_file: (params: RawToolParamsObj) => {
				const {
					start_line: startLineUnknown,
					end_line: endLineUnknown,
					page_number: pageNumberUnknown,
				} = params;
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const pageNumber = validatePageNum(pageNumberUnknown);

				let startLine = validateNumber(startLineUnknown, { default: null });
				let endLine = validateNumber(endLineUnknown, { default: null });

				if (startLine !== null && startLine < 1) startLine = null;
				if (endLine !== null && endLine < 1) endLine = null;

				return { path: filePath, startLine, endLine, pageNumber };
			},
			ls_dir: (params: RawToolParamsObj) => {
				const { page_number: pageNumberUnknown } = params;

				const dirPath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const pageNumber = validatePageNum(pageNumberUnknown);
				return { path: dirPath, pageNumber };
			},
			get_dir_tree: (params: RawToolParamsObj) => {
				const dirPath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				return { path: dirPath };
			},
			search_pathnames_only: (params: RawToolParamsObj) => {
				const {
					query: queryUnknown,
					search_in_folder: includeUnknown,
					page_number: pageNumberUnknown,
				} = params;

				const queryStr = validateStr('query', queryUnknown);
				const pageNumber = validatePageNum(pageNumberUnknown);
				const includePattern = validateOptionalStr('include_pattern', includeUnknown);

				return { query: queryStr, includePattern, pageNumber };
			},
			search_for_files: (params: RawToolParamsObj) => {
				const {
					query: queryUnknown,
					search_in_folder: searchInFolderUnknown,
					is_regex: isRegexUnknown,
					page_number: pageNumberUnknown,
				} = params;
				const queryStr = validateStr('query', queryUnknown);
				const pageNumber = validatePageNum(pageNumberUnknown);
				const searchInFolder = validateOptionalPath(searchInFolderUnknown, this._workspaceRoots);
				const isRegex = validateBoolean(isRegexUnknown, { default: false });
				return {
					query: queryStr,
					isRegex,
					searchInFolder,
					pageNumber,
				};
			},
			search_codebase: (params: RawToolParamsObj) => {
				const { query: queryUnknown, max_results: maxResultsUnknown } = params;
				const query = validateStr('query', queryUnknown);
				const maxResults = validateNumber(maxResultsUnknown, { default: 10 }) ?? 10;
				return { query, maxResults: Math.min(Math.max(maxResults, 1), 50) };
			},
			get_file_outline: (params: RawToolParamsObj) => {
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				return { path: filePath };
			},
			get_symbol: (params: RawToolParamsObj) => {
				const { symbol_name: symbolNameUnknown } = params;
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const symbolName = validateStr('symbolName', symbolNameUnknown);
				return { path: filePath, symbolName };
			},
			search_symbols: (params: RawToolParamsObj) => {
				const { query: queryUnknown, max_results: maxResultsUnknown } = params;
				const query = validateStr('query', queryUnknown);
				const maxResults = validateNumber(maxResultsUnknown, { default: 15 }) ?? 15;
				return { query, maxResults: Math.min(Math.max(maxResults, 1), 50) };
			},
			search_web: (params: RawToolParamsObj) => {
				const { query: queryUnknown, max_results: maxResultsUnknown } = params;
				const query = validateStr('query', queryUnknown);
				const maxResults = validateNumber(maxResultsUnknown, { default: 5 }) ?? 5;
				return { query, maxResults: Math.min(Math.max(maxResults, 1), 10) };
			},
			search_in_file: (params: RawToolParamsObj) => {
				const { query: queryUnknown, is_regex: isRegexUnknown } = params;
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const query = validateStr('query', queryUnknown);
				const isRegex = validateBoolean(isRegexUnknown, { default: false });
				return { path: filePath, query, isRegex };
			},

			read_lint_errors: (params: RawToolParamsObj) => {
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				return { path: filePath };
			},

			create_file_or_folder: (params: RawToolParamsObj) => {
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const uriStr = validateStr('path', pathParamFromRaw(params));
				const isFolder = checkIfIsFolder(uriStr);
				return { path: filePath, isFolder };
			},

			delete_file_or_folder: (params: RawToolParamsObj) => {
				const { is_recursive: isRecursiveUnknown } = params;
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const isRecursive = validateBoolean(isRecursiveUnknown, { default: false });
				const uriStr = validateStr('path', pathParamFromRaw(params));
				const isFolder = checkIfIsFolder(uriStr);
				return { path: filePath, isRecursive, isFolder };
			},

			rewrite_file: (params: RawToolParamsObj) => {
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const newContent = validateStr(
					'newContent',
					strParamFromRaw(params, 'new_content', 'newContent'),
				);
				return { path: filePath, newContent };
			},

			edit_file: (params: RawToolParamsObj) => {
				const filePath = validatePath(pathParamFromRaw(params), this._workspaceRoots);
				const searchReplaceBlocks = validateStr(
					'searchReplaceBlocks',
					strParamFromRaw(params, 'search_replace_blocks', 'searchReplaceBlocks'),
				);
				return { path: filePath, searchReplaceBlocks };
			},

			run_command: (params: RawToolParamsObj) => {
				const { command: commandUnknown, cwd: cwdUnknown } = params;
				const command = validateStr('command', commandUnknown);
				const cwd = validateOptionalStr('cwd', cwdUnknown);
				const terminalId = generateUuid();
				return { command, cwd, terminalId };
			},
			run_persistent_command: (params: RawToolParamsObj) => {
				const { command: commandUnknown, persistent_terminal_id: persistentTerminalIdUnknown } =
					params;
				const command = validateStr('command', commandUnknown);
				const persistentTerminalId = validateProposedTerminalId(persistentTerminalIdUnknown);
				return { command, persistentTerminalId };
			},
			open_persistent_terminal: (params: RawToolParamsObj) => {
				const { cwd: cwdUnknown } = params;
				const cwd = validateOptionalStr('cwd', cwdUnknown);
				return { cwd };
			},
			kill_persistent_terminal: (params: RawToolParamsObj) => {
				const { persistent_terminal_id: terminalIdUnknown } = params;
				const persistentTerminalId = validateProposedTerminalId(terminalIdUnknown);
				return { persistentTerminalId };
			},
		};

		this.callTool = {
			read_file: async ({ path: filePath, startLine, endLine, pageNumber }) => {
				let contents: string;
				try {
					contents = await readFile(filePath, 'utf8');
				} catch {
					const roots =
						this._workspaceRoots.length > 0
							? ` Workspace root(s): ${this._workspaceRoots.join(', ')}`
							: ' No workspace folder is mounted.';
					throw new Error(`File does not exist at "${filePath}".${roots}`);
				}
				this.fileContentCache.set(filePath, contents);

				return { result: sliceFileContents(contents, startLine, endLine, pageNumber) };
			},

			ls_dir: async ({ path: dirPath, pageNumber }) => {
				const dirResult = await computeDirectoryTree1Deep(dirPath, pageNumber);
				return { result: dirResult };
			},

			get_dir_tree: async ({ path: dirPath }) => {
				const str = await this.directoryStrService.getDirectoryStrTool(dirPath);
				return { result: { str } };
			},

			search_pathnames_only: async ({ query: queryStr, includePattern, pageNumber }) => {
				const searchRoots = this.workspaceRoots.length ? this.workspaceRoots : [process.cwd()];
				const allPaths: string[] = [];

				for (const root of searchRoots) {
					const patterns = includePattern
						? [path.isAbsolute(includePattern) ? includePattern : path.join(root, includePattern)]
						: [path.join(root, '**', `*${queryStr}*`)];
					for (const pattern of patterns) {
						const matches = await glob(pattern, { nodir: true, ignore: SEARCH_IGNORE, absolute: true });
						allPaths.push(...matches);
					}
				}

				allPaths.sort();
				const uniquePaths = [...new Set(allPaths)];

				const fromIdx = MAX_CHILDREN_URIs_PAGE * (pageNumber - 1);
				const toIdx = MAX_CHILDREN_URIs_PAGE * pageNumber - 1;
				const paths = uniquePaths.slice(fromIdx, toIdx + 1);
				const hasNextPage = uniquePaths.length - 1 - toIdx >= 1;
				return { result: { paths, hasNextPage } };
			},

			search_for_files: async ({ query: queryStr, isRegex, searchInFolder, pageNumber }) => {
				const searchRoots =
					searchInFolder === null
						? this.workspaceRoots.length
							? this.workspaceRoots
							: [process.cwd()]
						: [searchInFolder];

				const matchedPaths: string[] = [];
				const regex = isRegex ? new RegExp(queryStr) : null;

				for (const root of searchRoots) {
					const files = await glob(path.join(root, '**/*'), {
						nodir: true,
						ignore: SEARCH_IGNORE,
						absolute: true,
					});
					for (const file of files) {
						let content: string;
						try {
							content = await readFile(file, 'utf8');
						} catch {
							continue;
						}
						const found = regex ? regex.test(content) : content.includes(queryStr);
						if (found) {
							matchedPaths.push(file);
						}
					}
				}

				matchedPaths.sort();
				const fromIdx = MAX_CHILDREN_URIs_PAGE * (pageNumber - 1);
				const toIdx = MAX_CHILDREN_URIs_PAGE * pageNumber - 1;
				const paths = matchedPaths.slice(fromIdx, toIdx + 1);
				const hasNextPage = matchedPaths.length - 1 - toIdx >= 1;
				return { result: { paths, hasNextPage } };
			},

			search_codebase: async ({ query, maxResults }) => {
				if (this.workspaceRoots.length === 0) {
					throw new Error('No workspace folder open.');
				}
				const workspaceRoot = this.workspaceRoots[0];
				await this._refreshCachedProfile(workspaceRoot);
				const searchResults = await this.riafService.searchCodebase(workspaceRoot, query, maxResults);
				const results = searchResults.map((r) => ({
					filePath: r.filePath,
					startLine: r.startLine,
					endLine: r.endLine,
					snippet: r.snippet,
				}));
				return { result: { results, query } };
			},

			get_file_outline: async ({ path: filePath }) => {
				if (this.workspaceRoots.length === 0) {
					throw new Error('No workspace folder open.');
				}
				const workspaceRoot = this.workspaceRoots[0];
				await this._refreshCachedProfile(workspaceRoot);
				const symbols = await this.riafService.getFileOutline(workspaceRoot, filePath);

				if (symbols.length === 0) {
					return {
						result: {
							outline:
								`No indexed symbols found in ${filePath}.\n` +
								`The file may not be indexed yet, or may use an unsupported language.\n` +
								`Try read_file instead, or wait for indexing to complete.`,
						},
					};
				}

				const lines = symbols.map((s) => {
					const exportTag = s.isExported ? 'export ' : '       ';
					const range = `L${s.startLine}–${s.endLine}`.padEnd(12);
					const sig = (s.signature || `${s.kind} ${s.name}`).slice(0, 80);
					return `  ${range} ${exportTag}${s.kind.padEnd(10)} ${sig}`;
				});

				return {
					result: {
						outline: `File outline: ${filePath}\n${'─'.repeat(60)}\n${lines.join('\n')}`,
					},
				};
			},

			get_symbol: async ({ path: filePath, symbolName }) => {
				if (this.workspaceRoots.length === 0) {
					throw new Error('No workspace folder open.');
				}
				const workspaceRoot = this.workspaceRoots[0];
				await this._refreshCachedProfile(workspaceRoot);
				const sym = await this.riafService.getSymbol(workspaceRoot, filePath, symbolName);

				if (!sym) {
					return {
						result: {
							error:
								`Symbol '${symbolName}' not found in ${filePath}.\n` +
								`Use get_file_outline to see all available symbols.`,
						},
					};
				}

				const fileContent = await readFile(filePath, 'utf8');
				this.fileContentCache.set(filePath, fileContent);
				const allLines = fileContent.split('\n');
				const slice = allLines.slice(sym.startLine - 1, sym.endLine).join('\n');
				const header = sym.docstring ? `// ${sym.docstring}\n` : '';

				return {
					result: {
						source:
							`// ${filePath} — ${symbolName} (L${sym.startLine}–${sym.endLine})\n` +
							'```\n' +
							header +
							slice +
							'\n```',
						startLine: sym.startLine,
						endLine: sym.endLine,
					},
				};
			},

			search_symbols: async ({ query, maxResults }) => {
				if (this.workspaceRoots.length === 0) {
					throw new Error('No workspace folder open.');
				}
				const workspaceRoot = this.workspaceRoots[0];
				await this._refreshCachedProfile(workspaceRoot);
				const found = await this.riafService.searchSymbols(workspaceRoot, query, maxResults);

				if (found.length === 0) {
					return { result: { results: `No symbols found matching '${query}'.` } };
				}

				const lines = found.map(
					(s) =>
						`  ${s.kind.padEnd(10)} ${s.name.padEnd(30)} ` +
						`${s.filePath}:${s.startLine}` +
						(s.docstring ? `\n              ${s.docstring.slice(0, 80)}` : ''),
				);
				return {
					result: { results: `Symbols matching '${query}' (${found.length}):\n${lines.join('\n')}` },
				};
			},

			search_web: async ({ query }) => {
				return { result: { results: [], query } };
			},

			search_in_file: async ({ path: filePath, query, isRegex }) => {
				let contents: string;
				try {
					contents = await readFile(filePath, 'utf8');
				} catch {
					throw new Error(`No contents; File does not exist.`);
				}
				this.fileContentCache.set(filePath, contents);
				const contentOfLine = contents.split('\n');
				const totalLines = contentOfLine.length;
				const regex = isRegex ? new RegExp(query) : null;
				const lines: number[] = [];
				for (let i = 0; i < totalLines; i++) {
					const line = contentOfLine[i];
					if ((isRegex && regex!.test(line)) || (!isRegex && line.includes(query))) {
						const matchLine = i + 1;
						lines.push(matchLine);
					}
				}
				return { result: { lines } };
			},

			read_lint_errors: async () => {
				return { result: { lintErrors: null } };
			},

			create_file_or_folder: async ({ path: filePath, isFolder }) => {
				if (isFolder) {
					await mkdir(filePath, { recursive: true });
				} else {
					await mkdir(path.dirname(filePath), { recursive: true });
					await writeFile(filePath, '', 'utf8');
				}
				if (!isFolder) {
					this.notifyFileChanged(filePath, 'create');
				}
				return { result: {} };
			},

			delete_file_or_folder: async ({ path: filePath, isRecursive }) => {
				await rm(filePath, { recursive: isRecursive, force: true });
				this.notifyFileChanged(filePath, 'delete');
				return { result: {} };
			},

			rewrite_file: async ({ path: filePath, newContent }) => {
				logEditDiagnostic('tool_execute_start', {
					toolName: 'rewrite_file',
					uri: pathForLog(filePath),
					contentLen: newContent.length,
				});
				let existing = '';
				try {
					existing = await readFile(filePath, 'utf8');
				} catch {
					existing = '';
				}
				if (existing.trim() && !newContent.trim()) {
					throw new Error(
						'rewrite_file refused: new_content is empty but the file already has content. Provide the complete new file contents.',
					);
				}
				await rewriteFileContents(filePath, newContent);
				this.fileContentCache.set(filePath, newContent);
				this.notifyFileChanged(filePath, 'edit');
				return { result: { lintErrors: null } };
			},

			edit_file: async ({ path: filePath, searchReplaceBlocks }) => {
				logEditDiagnostic('tool_execute_start', {
					toolName: 'edit_file',
					uri: pathForLog(filePath),
					blocksLen: searchReplaceBlocks.length,
				});
				await applySearchReplaceBlocks(filePath, searchReplaceBlocks);
				try {
					const updated = await readFile(filePath, 'utf8');
					this.fileContentCache.set(filePath, updated);
				} catch {
					this.fileContentCache.delete(filePath);
				}
				this.notifyFileChanged(filePath, 'edit');
				return { result: { lintErrors: null } };
			},

			run_command: async ({ command, cwd, terminalId }) => {
				const workspaceRoot = this.workspaceRoots[0] ?? null;
				const resolvedCwd = cwd ?? workspaceRoot;
				if (isDevServerCommand(command) || isBackgroundShellCommand(command)) {
					const cleaned = stripBackgroundShellSuffix(command);
					const existingIds = this.listPersistentTerminalIds();
					const persistentTerminalId =
						existingIds[0] ??
						(await this.createPersistentTerminal({ cwd: resolvedCwd }));
					const { resPromise, interrupt } = await this.runTerminalCommand(cleaned, {
						type: 'persistent',
						persistentTerminalId,
					});
					return {
						result: resPromise.then((r) => ({
							...r,
							autoPersistentTerminalId: persistentTerminalId,
						})),
						interruptTool: interrupt,
					};
				}
				const { resPromise, interrupt } = await this.runTerminalCommand(command, {
					type: 'temporary',
					cwd: resolvedCwd,
					terminalId,
				});
				return { result: resPromise, interruptTool: interrupt };
			},

			run_persistent_command: async ({ command, persistentTerminalId }) => {
				const { resPromise, interrupt } = await this.runTerminalCommand(command, {
					type: 'persistent',
					persistentTerminalId,
				});
				return { result: resPromise, interruptTool: interrupt };
			},

			open_persistent_terminal: async ({ cwd }) => {
				const existingIds = this.listPersistentTerminalIds();
				if (existingIds.length) {
					return { result: { persistentTerminalId: existingIds[0] } };
				}
				const persistentTerminalId = await this.createPersistentTerminal({ cwd });
				return { result: { persistentTerminalId } };
			},

			kill_persistent_terminal: async ({ persistentTerminalId }) => {
				await this.killPersistentTerminal(persistentTerminalId);
				return { result: {} };
			},
		};

		const nextPageStr = (hasNextPage: boolean) => (hasNextPage ? '\n\n(more on next page...)' : '');

		const stringifyLintErrors = (lintErrors: LintErrorItem[]) => {
			return lintErrors
				.map(
					(e, i) =>
						`Error ${i + 1}:\nLines Affected: ${e.startLineNumber}-${e.endLineNumber}\nError message:${e.message}`,
				)
				.join('\n\n')
				.substring(0, MAX_FILE_CHARS_PAGE);
		};

		this.stringOfResult = {
			read_file: (params, result) => {
				return `${params.path}\n\`\`\`\n${result.fileContents}\n\`\`\`${nextPageStr(result.hasNextPage)}${result.hasNextPage ? `\nMore info because truncated: this file has ${result.totalNumLines} lines, or ${result.totalFileLen} characters.` : ''}`;
			},
			ls_dir: (params, result) => {
				const dirTreeStr = stringifyDirectoryTree1Deep(params, result);
				return dirTreeStr;
			},
			get_dir_tree: (_params, result) => {
				return result.str;
			},
			search_pathnames_only: (_params, result) => {
				return result.paths.join('\n') + nextPageStr(result.hasNextPage);
			},
			search_for_files: (_params, result) => {
				return result.paths.join('\n') + nextPageStr(result.hasNextPage);
			},
			search_codebase: (_params, result) => {
				if (result.results.length === 0) {
					return `No codebase matches found for query: "${result.query}".`;
				}
				const lines = result.results.map((r, i) => {
					return `${i + 1}. ${r.filePath}:${r.startLine}-${r.endLine}\n\`\`\`\n${r.snippet}\n\`\`\``;
				});
				return `Codebase search results for "${result.query}" (${result.results.length} matches):\n\n${lines.join('\n\n')}`;
			},
			get_file_outline: (_params, result) => {
				return result.outline;
			},
			get_symbol: (_params, result) => {
				if (result.error) {
					return result.error;
				}
				return result.source ?? '';
			},
			search_symbols: (_params, result) => {
				return result.results;
			},
			search_web: (_params, result) => {
				return `Web search is not available in this environment. No results for query: "${result.query}".`;
			},
			search_in_file: (params, result) => {
				let contents = this.fileContentCache.get(params.path);
				if (contents === undefined) {
					try {
						contents = readFileSync(params.path, 'utf8');
					} catch {
						return '<Error getting string of result>';
					}
				}
				const contentOfLine = contents.split('\n');
				const lines = result.lines
					.map((n) => {
						const lineContent = contentOfLine[n - 1] ?? '';
						return `Line ${n}:\n\`\`\`\n${lineContent}\n\`\`\``;
					})
					.join('\n\n');
				return lines;
			},
			read_lint_errors: (_params, result) => {
				return result.lintErrors ? stringifyLintErrors(result.lintErrors) : 'No lint errors found.';
			},
			delete_file_or_folder: (params, _result) => {
				return `URI ${params.path} successfully deleted.`;
			},
			edit_file: (params, result) => {
				const lintErrsString = this.settings.globalSettings.includeToolLintErrors
					? result.lintErrors
						? ` Lint errors found after change:\n${stringifyLintErrors(result.lintErrors)}.\nIf this is related to a change made while calling this tool, you might want to fix the error.`
						: ` No lint errors found.`
					: '';

				return `Change successfully made to ${params.path}.${lintErrsString}${buildVerificationReminder(this.cachedWorkspaceProfile)}`;
			},
			rewrite_file: (params, result) => {
				const lintErrsString = this.settings.globalSettings.includeToolLintErrors
					? result.lintErrors
						? ` Lint errors found after change:\n${stringifyLintErrors(result.lintErrors)}.\nIf this is related to a change made while calling this tool, you might want to fix the error.`
						: ` No lint errors found.`
					: '';

				return `Change successfully made to ${params.path}.${lintErrsString}${buildVerificationReminder(this.cachedWorkspaceProfile)}`;
			},
			create_file_or_folder: (params, _result) => {
				if (params.isFolder) {
					return `URI ${params.path} successfully created.`;
				}
				return `URI ${params.path} successfully created.${buildVerificationReminder(this.cachedWorkspaceProfile)}`;
			},
			run_command: (params, result) => {
				const { resolveReason, result: result_, autoPersistentTerminalId } = result;
				const plain = removeAnsiEscapeCodes(result_);
				const autoNote = autoPersistentTerminalId
					? `\n[Auto-routed to persistent terminal ${autoPersistentTerminalId} — do NOT use trailing & on run_command. Process keeps running; use run_command curl to verify endpoints.]`
					: '';
				if (resolveReason.type === 'done') {
					const persistNote = /\b(npm|pnpm|yarn)\s+(install|ci|add)\b/i.test(params.command)
						? '\n(package changes are on disk in the real workspace — node_modules is shared with your terminal)'
						: '';
					const emptyOutputNote =
						!plain.trim() || plain.trim() === `$ ${params.command.trim()}`
							? '\n\nWARNING: No command output was captured. If you need stdout, retry the command once — do NOT run more than 2 diagnostic loops.'
							: '';
					const installFailedNote =
						isPackageInstallCommand(params.command) &&
						resolveReason.exitCode === 0 &&
						!packageInstallLooksSuccessful(plain)
							? '\n\nINSTALL NOT VERIFIED — output does not confirm packages were installed. Retry run_command with the same install command and read errors above. Do NOT tell the user setup is complete.'
							: '';
					const curlNote =
						/\b(curl|wget|httpie|httpx)\b/i.test(params.command) &&
						/\b(localhost|127\.0\.0\.1)\b/i.test(params.command) &&
						resolveReason.exitCode === 0
							? '\n\nVERIFICATION COMPLETE — localhost responded successfully. Trove opened the preview in the editor. Give a concise summary to the user. Do NOT run more terminal commands or ask the user to run install/build/start.'
							: '';
					return `${plain}\n(exit code ${resolveReason.exitCode})${persistNote}${installFailedNote}${emptyOutputNote}${curlNote}${autoNote}`;
				}
				if (resolveReason.type === 'server_ready') {
					return `${plain}\nDev server appears ready in persistent terminal ${autoPersistentTerminalId ?? 'unknown'}. Run ONE run_command curl against the URL shown above — then stop.${autoNote}`;
				}
				if (resolveReason.type === 'timeout') {
					if (resolveReason.reason === 'absolute') {
						return `${plain}\nTerminal command ran in the chat sandbox but was killed after ${MAX_TERMINAL_COMMAND_TIME}s (maximum allowed time). Try running a narrower command or split the work into smaller steps.${autoNote}`;
					}
					if (resolveReason.reason === 'snapshot') {
						return `${plain}\nDev server snapshot after ${MAX_TERMINAL_BG_COMMAND_TIME}s in persistent terminal ${autoPersistentTerminalId ?? 'unknown'}. Process is still running — verify with run_command curl.${autoNote}`;
					}
					const inactiveLimit = resolveReason.inactiveTimeoutSeconds;
					return `${plain}\nTerminal command was killed after ${inactiveLimit}s of inactivity and did not finish successfully. Build/compile/test commands allow up to ${getTerminalInactiveTimeoutSeconds(params.command)}s of silence — retry with run_command.${autoNote}`;
				}
				throw new Error(
					`Unexpected internal error: Terminal command did not resolve with a valid reason.`,
				);
			},

			run_persistent_command: (params, result) => {
				const { resolveReason, result: result_ } = result;
				const plain = removeAnsiEscapeCodes(result_);
				const { persistentTerminalId } = params;
				if (resolveReason.type === 'done') {
					return `${plain}\n(exit code ${resolveReason.exitCode})`;
				}
				if (resolveReason.type === 'server_ready') {
					return `${plain}\nDev server is ready in terminal ${persistentTerminalId}. Use run_command curl to hit the endpoint while this process keeps running.`;
				}
				if (resolveReason.type === 'timeout') {
					return `${plain}\nProcess is running in terminal ${persistentTerminalId} (snapshot after ${MAX_TERMINAL_BG_COMMAND_TIME}s). Use run_command curl to verify while it stays alive.`;
				}
				throw new Error(
					`Unexpected internal error: Terminal command did not resolve with a valid reason.`,
				);
			},

			open_persistent_terminal: (_params, result) => {
				const { persistentTerminalId } = result;
				return `Persistent terminal ready. persistentTerminalId="${persistentTerminalId}". Reuse this ID — do NOT open another. Prefer run_command with the Start script from repository_context (auto-routes to persistent terminal).`;
			},
			kill_persistent_terminal: (params, _result) => {
				return `Successfully closed terminal "${params.persistentTerminalId}".`;
			},
		};
	}

	updateSettings(settings: TroveSettingsState): void {
		this.settings = settings;
	}

	mergeWorkspaceRoots(paths: string[]): void {
		for (const p of paths) {
			const normalized = path.resolve(p);
			if (!this._workspaceRoots.includes(normalized)) {
				this._workspaceRoots.push(normalized);
			}
		}
		this.directoryStrService.setWorkspaceRoots(this._workspaceRoots);
	}

	/** Return read_file tool output from cache (for duplicate-read skips). */
	readFileFromCache(params: BuiltinToolCallParams['read_file']): string | null {
		const cached = this.fileContentCache.get(params.path);
		if (cached === undefined) {
			return null;
		}
		const result = sliceFileContents(cached, params.startLine, params.endLine, params.pageNumber);
		return this.stringOfResult.read_file(params, result);
	}

	getCachedFileContent(filePath: string): string | undefined {
		return this.fileContentCache.get(filePath);
	}

	/** Read current file contents for checkpoint snapshots (before edits). */
	async readFileSnapshot(filePath: string): Promise<string | undefined> {
		const cached = this.fileContentCache.get(filePath);
		if (cached !== undefined) return cached;
		try {
			return await readFile(filePath, 'utf8');
		} catch {
			return undefined;
		}
	}

	private async _refreshCachedProfile(workspaceRoot: string): Promise<void> {
		const profile = await this.riafService.getWorkspaceProfile(workspaceRoot);
		if (profile) {
			this.cachedWorkspaceProfile = profile;
		}
	}

	private listPersistentTerminalIds(): string[] {
		return [...this.persistentTerminalIds];
	}

	private async createPersistentTerminal({ cwd }: { cwd: string | null }): Promise<string> {
		const resolvedCwd = cwd ?? this.workspaceRoots[0] ?? process.cwd();
		const persistentTerminalId = this.ptyManager.openPersistentTerminal(resolvedCwd);
		this.persistentTerminalIds.add(persistentTerminalId);
		return persistentTerminalId;
	}

	private async killPersistentTerminal(terminalId: string): Promise<void> {
		if (!this.persistentTerminalIds.has(terminalId)) {
			throw new Error(`Kill Terminal: Terminal with ID ${terminalId} did not exist.`);
		}
		this.ptyManager.killTerminal(terminalId);
		this.persistentTerminalIds.delete(terminalId);
	}

	private runTerminalCommand(
		command: string,
		opts:
			| { type: 'persistent'; persistentTerminalId: string }
			| { type: 'temporary'; cwd: string | null; terminalId: string },
	): {
		interrupt: () => void;
		resPromise: Promise<{ result: string; resolveReason: TerminalResolveReason }>;
	} {
		const isPersistent = opts.type === 'persistent';
		const commandToRun = isPersistent ? stripBackgroundShellSuffix(command) : command;
		const terminalId = isPersistent ? opts.persistentTerminalId : opts.terminalId;
		const cwd = !isPersistent ? (opts.cwd ?? this.workspaceRoots[0] ?? process.cwd()) : '';

		let output = '';
		let resolveReason: TerminalResolveReason | undefined;
		let resolveDone: (() => void) | null = null;
		let interrupted = false;
		let lastActivity = Date.now();

		const waitUntilDone = new Promise<void>((resolve) => {
			resolveDone = resolve;
		});

		const finishWaiting = () => {
			const done = resolveDone;
			resolveDone = null;
			done?.();
		};

		const markServerReady = () => {
			if (resolveReason) return;
			resolveReason = { type: 'server_ready' };
			finishWaiting();
		};

		const markDone = (exitCode: number, snapshot?: string): boolean => {
			if (resolveReason) return true;
			const plain = removeAnsiEscapeCodes(snapshot ?? output).trim();
			if (!terminalCommandLooksSuccessful(commandToRun, plain, exitCode)) {
				return false;
			}
			resolveReason = { type: 'done', exitCode };
			output = snapshot ?? output;
			finishWaiting();
			return true;
		};

		const onOutput = (data: string) => {
			output += data;
			lastActivity = Date.now();
			this.liveTerminalOutputHandler?.(commandToRun, output);
			if (isPersistent && SERVER_READY_OUTPUT_PATTERN.test(output)) {
				markServerReady();
			}
		};

		const interrupt = () => {
			interrupted = true;
			if (isPersistent) {
				void this.killPersistentTerminal(opts.persistentTerminalId);
			} else {
				this.ptyManager.killTerminal(opts.terminalId);
			}
		};

		const inactiveTimeoutSeconds = getTerminalInactiveTimeoutSeconds(commandToRun);
		const disposables: Array<() => void> = [];

		void (async () => {
			try {
				if (isPersistent) {
					await this.ptyManager.runPersistentCommand(terminalId, commandToRun, onOutput);
					if (!resolveReason && !interrupted) {
						markDone(0, output);
					}
				} else {
					const { exitCode, output: cmdOutput } = await this.ptyManager.runCommand(
						commandToRun,
						cwd,
						terminalId,
						onOutput,
					);
					if (cmdOutput) output = cmdOutput;
					if (!resolveReason && !interrupted) {
						markDone(exitCode, output);
					}
				}
			} catch {
				// command failed — fall through to timeout handling
			} finally {
				if (!resolveReason && !interrupted) {
					finishWaiting();
				}
			}
		})();

		if (isPersistent) {
			const snapshotTimer = setTimeout(() => {
				if (resolveReason || interrupted) return;
				resolveReason = {
					type: 'timeout',
					inactiveTimeoutSeconds: MAX_TERMINAL_BG_COMMAND_TIME,
					reason: 'snapshot',
				};
				finishWaiting();
			}, MAX_TERMINAL_BG_COMMAND_TIME * 1000);
			disposables.push(() => clearTimeout(snapshotTimer));
		} else {
			const inactivityInterval = setInterval(() => {
				if (resolveReason || interrupted) return;
				if (Date.now() - lastActivity >= inactiveTimeoutSeconds * 1000) {
					if (!markDone(0, output)) {
						resolveReason = {
							type: 'timeout',
							inactiveTimeoutSeconds,
							reason: 'inactivity',
						};
						finishWaiting();
					}
				}
			}, 500);
			disposables.push(() => clearInterval(inactivityInterval));

			const absoluteTimer = setTimeout(() => {
				if (resolveReason || interrupted) return;
				resolveReason = {
					type: 'timeout',
					inactiveTimeoutSeconds: MAX_TERMINAL_COMMAND_TIME,
					reason: 'absolute',
				};
				finishWaiting();
			}, MAX_TERMINAL_COMMAND_TIME * 1000);
			disposables.push(() => clearTimeout(absoluteTimer));
		}

		const resPromise = waitUntilDone.then(() => {
			disposables.forEach((d) => d());
			if (!resolveReason) {
				throw new Error('Unexpected internal error: Promise.any should have resolved with a reason.');
			}
			let result = removeAnsiEscapeCodes(output);
			if (!isPersistent) result = `$ ${command}\n${result}`;
			result = trimTerminalOutput(result);
			return { result, resolveReason };
		});

		return { interrupt, resPromise };
	}

	private notifyFileChanged(filePath: string, changeType: 'edit' | 'create' | 'delete'): void {
		try {
			this.onFileChanged?.(filePath, changeType);
		} catch {
			// UI notification must not break tool execution
		}
	}
}
