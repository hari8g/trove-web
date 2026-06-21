import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chunkFile } from '../code-chunker.js';
import { hashWorkspaceRoot, RiafDatabase } from '../riaf-db.js';

describe('codeChunker', () => {
  const workspaceHash = hashWorkspaceRoot('/tmp/test-workspace');

  it('chunks TypeScript functions and classes', () => {
    const content = [
      'export function foo() {',
      '  return 1;',
      '}',
      '',
      'export class Bar {',
      '  baz() {',
      '    return 2;',
      '  }',
      '}',
    ].join('\n');

    const chunks = chunkFile(workspaceHash, 'src/example.ts', content, 'TypeScript');
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.some((c) => c.chunkType === 'function')).toBe(true);
    expect(chunks.some((c) => c.chunkType === 'class')).toBe(true);
  });

  it('skips markdown files', () => {
    const chunks = chunkFile(workspaceHash, 'README.md', '# Title\n\nSome text.', 'Markdown');
    expect(chunks).toHaveLength(0);
  });

  it('falls back to file chunk when no boundaries found', () => {
    const content = 'const x = 1;\nconst y = 2;\nconst z = 3;\n';
    const chunks = chunkFile(workspaceHash, 'plain.js', content, 'JavaScript');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.chunkType).toBe('file');
  });
});

describe('RiafDatabase chunks', () => {
  let db: RiafDatabase | undefined;
  const workspaceHash = hashWorkspaceRoot('/tmp/phase3-test');
  const dbPath = join(tmpdir(), `trove-phase3-test-${randomBytes(8).toString('hex')}.db`);

  beforeAll(() => {
    db = new RiafDatabase(dbPath);
    db.upsertWorkspaceProfile(
      workspaceHash,
      {
        workspaceRoot: '/tmp/phase3-test',
        lastScannedAt: Date.now(),
        languageStack: ['TypeScript'],
        frameworks: [],
        packageManagers: [],
        buildCommands: [],
        testCommands: [],
        lintCommands: [],
        typecheckCommands: [],
        projectPurpose: null,
        architectureSummary: null,
        fileCount: 1,
        totalLoc: 10,
        isStale: false,
      },
      [],
    );

    db.replaceChunks(workspaceHash, [
      {
        id: 'chunk-1',
        filePath: 'src/auth/login.ts',
        chunkText:
          'export async function authenticateUser(credentials: Credentials) {\n  return validateSession(credentials);\n}',
        startLine: 1,
        endLine: 3,
        chunkType: 'function',
      },
      {
        id: 'chunk-2',
        filePath: 'src/ipc/channel.ts',
        chunkText:
          'mainProcessElectronServer.registerChannel("trove-channel-repoIntelligence", repoIntelligenceChannel);',
        startLine: 10,
        endLine: 12,
        chunkType: 'block',
      },
    ]);
  });

  afterAll(() => {
    db?.close();
  });

  it('searchCodebase finds authentication-related code', () => {
    const results = db.searchCodebase(workspaceHash, 'authenticate session', 5);
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0]?.filePath).toContain('auth');
  });

  it('searchCodebase finds IPC channel registration', () => {
    const results = db.searchCodebase(workspaceHash, 'registerChannel repoIntelligence', 5);
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0]?.filePath).toContain('channel');
  });

  it('searchCodebase returns empty for nonsense query', () => {
    const results = db.searchCodebase(workspaceHash, 'xyzzy quantum entanglement', 5);
    expect(results).toHaveLength(0);
  });

  it('getChunkCount returns indexed chunk total', () => {
    expect(db.getChunkCount(workspaceHash)).toBe(2);
  });
});

describe('RiafDatabase legacy migration', () => {
  it('migrates legacy symbol_id schema and symbols_fts without workspace_hash', () => {
    const legacyPath = join(tmpdir(), `trove-legacy-test-${randomBytes(8).toString('hex')}.db`);
    const legacyDb = new Database(legacyPath);
    legacyDb.exec(`
      CREATE TABLE workspace_profiles (
        workspace_hash TEXT PRIMARY KEY,
        workspace_root TEXT NOT NULL,
        last_scanned_at INTEGER NOT NULL,
        language_stack TEXT NOT NULL,
        frameworks TEXT NOT NULL,
        package_managers TEXT NOT NULL,
        build_commands TEXT NOT NULL,
        test_commands TEXT NOT NULL,
        lint_commands TEXT NOT NULL,
        typecheck_commands TEXT NOT NULL,
        project_purpose TEXT,
        architecture_summary TEXT,
        file_count INTEGER,
        total_loc INTEGER,
        stale INTEGER DEFAULT 0
      );
      CREATE TABLE file_metadata (
        workspace_hash TEXT NOT NULL,
        file_path TEXT NOT NULL,
        language TEXT,
        last_modified INTEGER NOT NULL,
        size_bytes INTEGER,
        PRIMARY KEY (workspace_hash, file_path)
      );
      INSERT INTO workspace_profiles VALUES ('wh', '/tmp/w', 1, '[]', '[]', '[]', '[]', '[]', '[]', '[]', NULL, NULL, 0, 0, 0);
      INSERT INTO file_metadata VALUES ('wh', 'src/a.ts', 'TypeScript', 1, 100);
      CREATE TABLE symbols (
        symbol_id TEXT PRIMARY KEY,
        workspace_hash TEXT NOT NULL,
        file_path TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        signature TEXT,
        docstring TEXT,
        is_exported INTEGER NOT NULL DEFAULT 0,
        is_async INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT NOT NULL,
        indexed_at INTEGER NOT NULL
      );
      CREATE VIRTUAL TABLE symbols_fts USING fts5(
        name, signature, docstring, content='symbols', content_rowid='rowid'
      );
    `);
    legacyDb.close();

    const db = new RiafDatabase(legacyPath);
    db.replaceSymbolsForFile('wh', 'src/a.ts', [
      {
        name: 'foo',
        kind: 'function',
        filePath: 'src/a.ts',
        startLine: 1,
        endLine: 3,
        signature: 'function foo()',
        docstring: '',
        isExported: true,
        contentHash: 'abc123',
      },
    ]);
    const outline = db.getFileOutline('wh', 'src/a.ts');
    expect(outline).toHaveLength(1);
    expect(outline[0]?.name).toBe('foo');
    db.close();
  });
});
