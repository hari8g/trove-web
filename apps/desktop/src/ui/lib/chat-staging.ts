import type { FileTreeNode, StagingSelection } from '@trove/shared-types';

export function collectFilePaths(nodes: FileTreeNode[], acc: string[] = []): string[] {
  for (const node of nodes) {
    if (!node.isDirectory) {
      acc.push(node.path);
    } else if (node.children) {
      collectFilePaths(node.children, acc);
    }
  }
  return acc;
}

const languageFromPath = (filePath: string): string => {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    py: 'python',
    css: 'css',
    html: 'html',
    json: 'json',
    md: 'markdown',
  };
  return map[ext] ?? 'plaintext';
};

/** Resolve @mentions in message text to staging selections. */
export function buildStagingSelectionsFromText(
  text: string,
  workspaceFilePaths: string[],
): StagingSelection[] {
  const mentionPattern = /@([\w./-]+)/g;
  const selections: StagingSelection[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(mentionPattern)) {
    const token = match[1];
    if (!token) continue;

    const resolved =
      workspaceFilePaths.find((p) => p.endsWith(`/${token}`) || p.endsWith(`\\${token}`)) ??
      workspaceFilePaths.find((p) => p.split(/[/\\]/).pop() === token);

    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      selections.push({
        type: 'File',
        path: resolved,
        language: languageFromPath(resolved),
      });
    }
  }

  return selections;
}

export function filterFileSuggestions(query: string, paths: string[], limit = 12): string[] {
  const q = query.toLowerCase();
  return paths
    .filter((p) => {
      const name = p.split(/[/\\]/).pop()?.toLowerCase() ?? '';
      return name.includes(q) || p.toLowerCase().includes(q);
    })
    .slice(0, limit);
}
