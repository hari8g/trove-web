// Port from: trove_v1/src/vs/workbench/contrib/trove/common/repoIntelligenceTypes.ts
// Changes: removed VS Code DI decorators and service interfaces

export const REPO_INTEL_CHANNEL = 'trove-channel-repoIntelligence';

export type CommandPurpose = 'build' | 'test' | 'lint' | 'typecheck' | 'start' | 'format';

export type CommandEntry = {
  command: string;
  purpose: CommandPurpose;
  confidence: 'high' | 'medium' | 'low';
  source: string;
};

export type FrameworkEntry = {
  name: string;
  version: string | null;
  confidence: 'high' | 'medium' | 'low';
};

export type WorkspaceProfile = {
  workspaceRoot: string;
  lastScannedAt: number;
  languageStack: string[];
  frameworks: FrameworkEntry[];
  packageManagers: string[];
  buildCommands: CommandEntry[];
  testCommands: CommandEntry[];
  lintCommands: CommandEntry[];
  typecheckCommands: CommandEntry[];
  projectPurpose: string | null;
  architectureSummary: string | null;
  fileCount: number;
  totalLoc: number;
  isStale: boolean;
};

export type FileMetadataEntry = {
  filePath: string;
  language: string | null;
  lastModified: number;
  sizeBytes: number;
};

export type CodeChunkType = 'function' | 'class' | 'block' | 'file';

export type CodeChunk = {
  id: string;
  filePath: string;
  chunkText: string;
  startLine: number;
  endLine: number;
  chunkType: CodeChunkType;
};

export type CodebaseSearchResult = {
  filePath: string;
  startLine: number;
  endLine: number;
  snippet: string;
  score: number;
};

export type ExtractedSymbol = {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'const';
  filePath: string;
  startLine: number;
  endLine: number;
  signature: string;
  docstring: string;
  isExported: boolean;
  contentHash: string;
};

export const REPO_INTEL_PROFILE_STALE_MS = 24 * 60 * 60 * 1000;

export const REPO_PROFILE_MAX_CHARS: Record<'agent' | 'gather' | 'normal', number> = {
  agent: 4_800,
  gather: 3_200,
  normal: 1_600,
};
