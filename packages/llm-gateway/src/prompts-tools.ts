import type {
  BuiltinToolCallParams,
  BuiltinToolName,
  BuiltinToolResultType,
  ChatMode,
  InternalToolInfo,
  ToolName,
} from '@trove/shared-types';
import { approvalTypeOfBuiltinToolName } from '@trove/shared-types';

const tripleTick = ['```', '```'] as const;

// terminal tool info
export const MAX_TERMINAL_CHARS = 100_000
/** Default inactivity timeout for quick shell commands (grep, git status, etc.) */
export const MAX_TERMINAL_INACTIVE_TIME = 30 // seconds
/** Inactivity timeout for compile/build/test/install commands that may run silently for minutes */
export const MAX_TERMINAL_INACTIVE_TIME_LONG = 600 // seconds (10 minutes)
/** Hard cap — command is killed even if output keeps streaming */
export const MAX_TERMINAL_COMMAND_TIME = 1800 // seconds (30 minutes)
/** Seconds to wait before returning a snapshot for persistent / dev-server commands (process keeps running). */
export const MAX_TERMINAL_BG_COMMAND_TIME = 45

const LONG_RUNNING_TERMINAL_COMMAND_PATTERN = /\b(npm|pnpm|yarn|npx|node)\s+(run\s+)?(compile|build|test|watch|ci|lint|typecheck|check|hygiene|dist|install)\b|\b(gulp|tsc|webpack|vite\s+build|cargo\s+(build|test)|make\b|cmake|gradle|mvn)\b|\bnpm\s+(ci|install)\b|\bpnpm\s+(i|install|add)\b|\byarn\s+(install|add)\b/i

export const DEV_SERVER_COMMAND_PATTERN = /\b(npm|pnpm|yarn)\s+(run\s+)?(server|dev|start|serve)\b|\bnpx\s+(tsx|ts-node|nodemon)\b|\b(tsx|nodemon)\s+\S|\bnode\s+\S*(server|index)\./i

export const SERVER_READY_OUTPUT_PATTERN = /\b(listening|running|ready|started)\b.*\b(port|localhost|http|127\.0\.0\.1)\b|\blocalhost:\d+\b|\b127\.0\.0\.1:\d+\b|\bServer running at\b/i

export const isLongRunningTerminalCommand = (command: string): boolean =>
	LONG_RUNNING_TERMINAL_COMMAND_PATTERN.test(command.trim())

export const isBackgroundShellCommand = (command: string): boolean =>
	/\s&\s*$/.test(command.trim())

export const isDevServerCommand = (command: string): boolean => {
	const trimmed = stripBackgroundShellSuffix(command)
	return DEV_SERVER_COMMAND_PATTERN.test(trimmed) || isBackgroundShellCommand(command)
}

export const stripBackgroundShellSuffix = (command: string): string =>
	command.trim().replace(/\s&\s*$/, '')

export const getTerminalInactiveTimeoutSeconds = (command: string): number => {
	// Fast npm/pnpm install often finishes in seconds then goes silent — don't wait 10 minutes
	if (isPackageInstallCommand(command)) return 20
	if (isLongRunningTerminalCommand(command)) return MAX_TERMINAL_INACTIVE_TIME_LONG
	return MAX_TERMINAL_INACTIVE_TIME
}

/** Package manager install/ci/add commands — must verify output, not just exit code. */
export const isPackageInstallCommand = (command: string): boolean =>
	/\b(npm|pnpm|yarn|bun)\s+(install|ci|add)\b|\bpnpm\s+i\b|\byarn\s+install\b/i.test(command.trim())

/** Heuristic: npm/pnpm/yarn install output indicates packages were actually installed. */
export const packageInstallLooksSuccessful = (output: string): boolean => {
	const plain = output
	if (!plain.trim()) return false
	if (/\bnpm ERR!|\bERR! code |\bcommand failed\b|\bELIFECYCLE\b|\bE404\b|\bgyp ERR!/i.test(plain)) return false
	return /\badded \d+ packages\b/i.test(plain)
		|| /\bup to date,?\s+audited\b/i.test(plain)
		|| /\bup to date in \d+/i.test(plain)
		|| /\baudited \d+ packages?\b/i.test(plain)
		|| /\bfound 0 vulnerabilities\b/i.test(plain)
		|| (/\bnpm\s+install\b/i.test(plain) && /\bpackages?\b/i.test(plain) && !/\berror\b/i.test(plain))
}

/** Whether terminal output + exit code indicate the command truly succeeded (guards false OSC/cmdCap positives). */
export const terminalCommandLooksSuccessful = (command: string, output: string, exitCode: number): boolean => {
	if (exitCode !== 0) return false
	if (isPackageInstallCommand(command)) return packageInstallLooksSuccessful(output)
	const plain = output
	if (/\bnpm ERR!|\bERR! code |\bcommand failed\b|\bELIFECYCLE\b|\berror TS\d+/i.test(plain)) return false
	return true
}

// Maximum character limits for prefix and suffix context
export const MAX_PREFIX_SUFFIX_CHARS = 20_000


export const ORIGINAL = `<<<<<<< ORIGINAL`
export const DIVIDER = `=======`
export const FINAL = `>>>>>>> UPDATED`



const searchReplaceBlockTemplate = `\
${ORIGINAL}
// ... original code goes here
${DIVIDER}
// ... final code goes here
${FINAL}

${ORIGINAL}
// ... original code goes here
${DIVIDER}
// ... final code goes here
${FINAL}`




const createSearchReplaceBlocks_systemMessage = `\
You are a coding assistant that takes in a diff, and outputs SEARCH/REPLACE code blocks to implement the change(s) in the diff.
The diff will be labeled \`DIFF\` and the original file will be labeled \`ORIGINAL_FILE\`.

Format your SEARCH/REPLACE blocks as follows:
${tripleTick[0]}
${searchReplaceBlockTemplate}
${tripleTick[1]}

1. Your SEARCH/REPLACE block(s) must implement the diff EXACTLY. Do NOT leave anything out.

2. You are allowed to output multiple SEARCH/REPLACE blocks to implement the change.

3. Assume any comments in the diff are PART OF THE CHANGE. Include them in the output.

4. Your output should consist ONLY of SEARCH/REPLACE blocks. Do NOT output any text or explanations before or after this.

5. The ORIGINAL code in each SEARCH/REPLACE block must EXACTLY match lines in the original file. Do not add or remove any whitespace, comments, or modifications from the original code.

6. Each ORIGINAL text must be large enough to uniquely identify the change in the file. However, bias towards writing as little as possible.

7. Each ORIGINAL text must be DISJOINT from all other ORIGINAL text.

## EXAMPLE 1
DIFF
${tripleTick[0]}
// ... existing code
let x = 6.5
// ... existing code
${tripleTick[1]}

ORIGINAL_FILE
${tripleTick[0]}
let w = 5
let x = 6
let y = 7
let z = 8
${tripleTick[1]}

ACCEPTED OUTPUT
${tripleTick[0]}
${ORIGINAL}
let x = 6
${DIVIDER}
let x = 6.5
${FINAL}
${tripleTick[1]}`


const replaceTool_description = `\
A string of SEARCH/REPLACE block(s) which will be applied to the given file.
Your SEARCH/REPLACE blocks string must be formatted as follows:
${searchReplaceBlockTemplate}

## Guidelines:

1. You may output multiple search replace blocks if needed.

2. The ORIGINAL code in each SEARCH/REPLACE block must EXACTLY match lines in the original file. Do not add or remove any whitespace or comments from the original code.

3. Each ORIGINAL text must be large enough to uniquely identify the change. However, bias towards writing as little as possible.

4. Each ORIGINAL text must be DISJOINT from all other ORIGINAL text.

5. This field is a STRING (not an array).`


// ======================================================== tools ========================================================


const chatSuggestionDiffExample = `\
${tripleTick[0]}typescript
/Users/username/Dekstop/my_project/app.ts
// ... existing code ...
// {{change 1}}
// ... existing code ...
// {{change 2}}
// ... existing code ...
// {{change 3}}
// ... existing code ...
${tripleTick[1]}`




const pathParam = (object: string) => ({
	path: { description: `The FULL path to the ${object}.` }
})

const paginationParam = {
	page_number: { description: 'Optional. The page number of the result. Default is 1.' }
} as const



const terminalDescHelper = `Runs in a real workspace shell (same cwd and filesystem as your project — npm install, node_modules, and file changes persist across run_command calls in one agent turn). Each run_command reuses the same sandbox shell until the agent finishes. Use run_command for one-shot commands (install, build, test, curl). For dev servers, use run_command with npm run dev/start — it auto-routes to a persistent Trove Agent terminal. NEVER append & to run_command. When working with git and tools that open an editor (e.g. git diff), pipe to cat.`

const cwdHelper = 'Optional. The directory in which to run the command. Defaults to the first workspace folder.'

export type SnakeCase<S extends string> =
	// exact acronym URI
	S extends 'URI' ? 'uri'
	// suffix URI: e.g. 'rootURI' -> snakeCase('root') + '_uri'
	: S extends `${infer Prefix}URI` ? `${SnakeCase<Prefix>}_uri`
	// default: for each char, prefix '_' on uppercase letters
	: S extends `${infer C}${infer Rest}`
	? `${C extends Lowercase<C> ? C : `_${Lowercase<C>}`}${SnakeCase<Rest>}`
	: S;

export type SnakeCaseKeys<T extends Record<string, any>> = {
	[K in keyof T as SnakeCase<Extract<K, string>>]: T[K]
};



export const builtinTools: {
	[T in keyof BuiltinToolCallParams]: {
		name: string;
		description: string;
		// more params can be generated than exist here, but these params must be a subset of them
		params: Partial<{ [paramName in keyof SnakeCaseKeys<BuiltinToolCallParams[T]>]: { description: string } }>
	}
} = {
	// --- context-gathering (read/search/list) ---

	read_file: {
		name: 'read_file',
		description: `Returns full contents of a given file.`,
		params: {
			...pathParam('file'),
			start_line: { description: 'Optional. Do NOT fill this field in unless you were specifically given exact line numbers to search. Defaults to the beginning of the file.' },
			end_line: { description: 'Optional. Do NOT fill this field in unless you were specifically given exact line numbers to search. Defaults to the end of the file.' },
			...paginationParam,
		},
	},

	ls_dir: {
		name: 'ls_dir',
		description: `Lists all files and folders in the given URI.`,
		params: {
			path: { description: `Optional. The FULL path to the folder. Leave this as empty or "" to search all folders.` },
			...paginationParam,
		},
	},

	get_dir_tree: {
		name: 'get_dir_tree',
		description: `This is a very effective way to learn about the user's codebase. Returns a tree diagram of all the files and folders in the given folder. `,
		params: {
			...pathParam('folder')
		}
	},

	// pathname_search: {
	// 	name: 'pathname_search',
	// 	description: `Returns all pathnames that match a given \`find\`-style query over the entire workspace. ONLY searches file names. ONLY searches the current workspace. You should use this when looking for a file with a specific name or path. ${paginationHelper.desc}`,

	search_pathnames_only: {
		name: 'search_pathnames_only',
		description: `Returns all pathnames that match a given query (searches ONLY file names). You should use this when looking for a file with a specific name or path.`,
		params: {
			query: { description: `Your query for the search.` },
			include_pattern: { description: 'Optional. Only fill this in if you need to limit your search because there were too many results.' },
			...paginationParam,
		},
	},



	search_for_files: {
		name: 'search_for_files',
		description: `Returns a list of file names whose content matches the given query. The query can be any substring or regex.`,
		params: {
			query: { description: `Your query for the search.` },
			search_in_folder: { description: 'Optional. Leave as blank by default. ONLY fill this in if your previous search with the same query was truncated. Searches descendants of this folder only.' },
			is_regex: { description: 'Optional. Default is false. Whether the query is a regex.' },
			...paginationParam,
		},
	},

	search_codebase: {
		name: 'search_codebase',
		description: `Semantically search the codebase for code related to a natural-language query. Returns ranked file paths, line ranges, and short snippets. Prefer this over search_for_files when exploring concepts (e.g. "error handling", "thread state", "authentication").`,
		params: {
			query: { description: 'Natural language description of what to find.' },
			max_results: { description: 'Optional. Max results to return (default 10).' },
		},
	},

	get_file_outline: {
		name: 'get_file_outline',
		description: `Get a structural outline of a file: all functions, classes, interfaces, types and enums with their line ranges and signatures. Use this BEFORE read_file on any file >100 lines to decide what to read. Cost: ~50 tokens regardless of file size (vs 500–5000 for read_file).`,
		params: {
			...pathParam('file'),
		},
	},

	get_symbol: {
		name: 'get_symbol',
		description: `Get the complete source code of one named symbol (function, class, interface, type, or enum) by name. Reads only that symbol's lines — much cheaper than reading the whole file. Use get_file_outline first to confirm the symbol exists.`,
		params: {
			...pathParam('file'),
			symbol_name: { description: 'Exact name of the function, class, interface, type, or enum' },
		},
	},

	search_symbols: {
		name: 'search_symbols',
		description: `Search for symbols by name or description across the entire codebase. Returns symbol names, kinds, file paths, and signatures — no file content. Use to locate where something is implemented before using get_symbol or read_file.`,
		params: {
			query: { description: 'Symbol name, partial name, or description' },
			max_results: { description: 'Optional. Max results to return (default 15).' },
		},
	},

	search_web: {
		name: 'search_web',
		description: `Search the public web for documentation, APIs, libraries, or recent information not in the workspace. Use when the user asks about external docs, package versions, or topics outside the repo.`,
		params: {
			query: { description: 'Search query.' },
			max_results: { description: 'Optional. Max results to return (default 5).' },
		},
	},

	// add new search_in_file tool
	search_in_file: {
		name: 'search_in_file',
		description: `Returns an array of all the start line numbers where the content appears in the file.`,
		params: {
			...pathParam('file'),
			query: { description: 'The string or regex to search for in the file.' },
			is_regex: { description: 'Optional. Default is false. Whether the query is a regex.' }
		}
	},

	read_lint_errors: {
		name: 'read_lint_errors',
		description: `Use this tool to view all the lint errors on a file.`,
		params: {
			...pathParam('file'),
		},
	},

	// --- editing (create/delete) ---

	create_file_or_folder: {
		name: 'create_file_or_folder',
		description: `Create a file or folder at the given path. To create a folder, the path MUST end with a trailing slash.`,
		params: {
			...pathParam('file or folder'),
		},
	},

	delete_file_or_folder: {
		name: 'delete_file_or_folder',
		description: `Delete a file or folder at the given path.`,
		params: {
			...pathParam('file or folder'),
			is_recursive: { description: 'Optional. Return true to delete recursively.' }
		},
	},

	edit_file: {
		name: 'edit_file',
		description: `Edit the contents of a file. Provide the file URI and ONE string containing SEARCH/REPLACE block(s) for this edit. For large files (>3KB) or theme/CSS rewrites, use several edit_file calls with 1–3 blocks each — never put an entire large file in one call.`,
		params: {
			...pathParam('file'),
			search_replace_blocks: { description: replaceTool_description }
		},
	},

	rewrite_file: {
		name: 'rewrite_file',
		description: `Replaces an entire file with new contents. ONLY for small files under ~3KB (e.g. a file you just created). For larger files use multiple edit_file calls with 1–3 SEARCH/REPLACE blocks each — rewrite_file will fail if the output is too large.`,
		params: {
			...pathParam('file'),
			new_content: { description: `The new contents of the file. Must be a string.` }
		},
	},
	run_command: {
		name: 'run_command',
		description: `Runs a terminal command in the chat sandbox and waits for the result (times out after ${MAX_TERMINAL_INACTIVE_TIME}s of inactivity for quick commands, or ${MAX_TERMINAL_INACTIVE_TIME_LONG}s for build/compile/test). ${terminalDescHelper}`,
		params: {
			command: { description: 'The terminal command to run.' },
			cwd: { description: cwdHelper },
		},
	},

	run_persistent_command: {
		name: 'run_persistent_command',
		description: `Runs a command in a persistent terminal from open_persistent_terminal. Use for dev servers (npm run dev/server/start) — returns a snapshot after the server starts (or ${MAX_TERMINAL_BG_COMMAND_TIME}s) while the process keeps running. Then use run_command for curl/tests against localhost. ${terminalDescHelper}`,
		params: {
			command: { description: 'The terminal command to run.' },
			persistent_terminal_id: { description: 'The ID of the terminal created using open_persistent_terminal.' },
		},
	},



	open_persistent_terminal: {
		name: 'open_persistent_terminal',
		description: `Opens a persistent terminal for long-running processes (dev servers, watchers). Prefer run_command with a dev-server script instead — it auto-creates/reuses a persistent terminal. Only call this if no persistent terminal IDs are listed in system info. Do NOT open multiple terminals.`,
		params: {
			cwd: { description: cwdHelper },
		}
	},


	kill_persistent_terminal: {
		name: 'kill_persistent_terminal',
		description: `Closes a persistent terminal. Avoid during verification — only use if the user asks or you must free a stuck process after a failed start.`,
		params: { persistent_terminal_id: { description: `The ID of the persistent terminal.` } }
	}


	// go_to_definition
	// go_to_usages

} satisfies { [T in keyof BuiltinToolResultType]: InternalToolInfo }




export const builtinToolNames = Object.keys(builtinTools) as BuiltinToolName[]
const toolNamesSet = new Set<string>(builtinToolNames)
export const isABuiltinToolName = (toolName: string): toolName is BuiltinToolName => {
	const isAToolName = toolNamesSet.has(toolName)
	return isAToolName
}





export const availableTools = (chatMode: ChatMode | null, mcpTools: InternalToolInfo[] | undefined) => {

	const builtinToolNames: BuiltinToolName[] | undefined = chatMode === 'normal' ? undefined
		: chatMode === 'gather' ? (Object.keys(builtinTools) as BuiltinToolName[]).filter(toolName => !(toolName in approvalTypeOfBuiltinToolName))
			: chatMode === 'agent' ? Object.keys(builtinTools) as BuiltinToolName[]
				: undefined

	const effectiveBuiltinTools = builtinToolNames?.map(toolName => builtinTools[toolName]) ?? undefined
	const effectiveMCPTools = chatMode === 'agent' ? mcpTools : undefined

	const tools: InternalToolInfo[] | undefined = !(builtinToolNames || mcpTools) ? undefined
		: [
			...effectiveBuiltinTools ?? [],
			...effectiveMCPTools ?? [],
		].sort((a, b) => a.name.localeCompare(b.name))

	return tools
}

