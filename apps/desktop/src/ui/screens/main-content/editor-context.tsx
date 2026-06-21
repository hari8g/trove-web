import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { useTroveEventListeners } from '../../hooks/use-trove-events';
import { pathsEqual } from '../../lib/path-utils';

export type AgentDiffState = {
  before: string;
  after: string;
};

export type EditorTabKind = 'file' | 'preview';

export type EditorTab = {
  id: string;
  kind: EditorTabKind;
  filePath: string;
  fileName: string;
  previewUrl: string | null;
  previewReloadToken: number;
  content: string | null;
  isDirty: boolean;
  isReadOnly: boolean;
  contentRevision: number;
  agentDiff: AgentDiffState | null;
};

type EditorContextValue = {
  tabs: EditorTab[];
  activeTabId: string | null;
  activeTab: EditorTab | undefined;
  openFile: (filePath: string) => Promise<void>;
  openPreview: (url: string) => void;
  reloadPreview: (tabId?: string) => void;
  closeTab: (id: string) => void;
  selectTab: (id: string) => void;
  updateTabContent: (id: string, content: string) => void;
  saveActiveTab: () => Promise<void>;
  acceptAgentDiff: (id: string) => void;
  rejectAgentDiff: (id: string) => Promise<void>;
  acceptAllAgentDiffs: () => void;
  rejectAllAgentDiffs: () => Promise<void>;
  pendingAgentDiffCount: number;
};

const EditorContext = createContext<EditorContextValue | null>(null);

function fileNameFromPath(filePath: string): string {
  return filePath.split(/[/\\]/).pop() ?? filePath;
}

function previewTabId(url: string): string {
  return `preview:${url}`;
}

function previewTabLabel(url: string): string {
  try {
    const host = new URL(url).host;
    return host ? `Preview (${host})` : 'Preview';
  } catch {
    return 'Preview';
  }
}

function createTab(filePath: string, partial?: Partial<EditorTab>): EditorTab {
  return {
    id: filePath,
    kind: 'file',
    filePath,
    fileName: fileNameFromPath(filePath),
    previewUrl: null,
    previewReloadToken: 0,
    content: null,
    isDirty: false,
    isReadOnly: false,
    contentRevision: 0,
    agentDiff: null,
    ...partial,
  };
}

function createPreviewTab(url: string): EditorTab {
  const id = previewTabId(url);
  return {
    id,
    kind: 'preview',
    filePath: url,
    fileName: previewTabLabel(url),
    previewUrl: url,
    previewReloadToken: 0,
    content: null,
    isDirty: false,
    isReadOnly: true,
    contentRevision: 0,
    agentDiff: null,
  };
}

export function EditorProvider({ children }: { children: ReactNode }) {
  const { fileSystem, workspace } = useKartonProcedure();
  const workspaceMounts = useKartonState((s) => s.workspaceMounts);
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const activeTab = tabs.find((t) => t.id === activeTabId);

  const refreshFileTreeForPath = useCallback(
    (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      for (const mount of workspaceMounts) {
        const root = mount.rootPath.replace(/\\/g, '/');
        if (normalized.startsWith(root)) {
          void workspace.refreshTree(mount.key);
          return;
        }
      }
    },
    [workspace, workspaceMounts],
  );

  const applyAgentFileChange = useCallback(
    async (filePath: string, changeType: 'edit' | 'create' | 'delete') => {
      refreshFileTreeForPath(filePath);

      if (changeType === 'delete') {
        setTabs((prev) => {
          const existing = prev.find((t) => pathsEqual(t.filePath, filePath));
          if (existing && existing.isDirty) return prev;
          if (existing?.id === activeTabId) {
            const next = prev.filter((t) => !pathsEqual(t.filePath, filePath));
            const fallback = next[next.length - 1];
            setActiveTabId(fallback?.id ?? null);
            return next;
          }
          return prev.filter((t) => !pathsEqual(t.filePath, filePath));
        });
        return;
      }

      let diskContent = '';
      try {
        diskContent = await fileSystem.readFile(filePath);
      } catch {
        return;
      }

      setTabs((prev) => {
        const existing = prev.find((t) => pathsEqual(t.filePath, filePath));
        if (existing) {
          if (existing.isDirty) {
            return prev.map((t) =>
              pathsEqual(t.filePath, filePath)
                ? {
                    ...t,
                    agentDiff: {
                      before: t.agentDiff?.before ?? t.content ?? '',
                      after: diskContent,
                    },
                    contentRevision: t.contentRevision + 1,
                  }
                : t,
            );
          }

          const before = existing.agentDiff?.before ?? existing.content ?? '';
          const showDiff = before !== diskContent;
          return prev.map((t) =>
            pathsEqual(t.filePath, filePath)
              ? {
                  ...t,
                  content: diskContent,
                  isDirty: false,
                  isReadOnly: false,
                  contentRevision: t.contentRevision + 1,
                  agentDiff: showDiff ? { before, after: diskContent } : null,
                }
              : t,
          );
        }

        const tab = createTab(filePath, {
          content: diskContent,
          agentDiff: diskContent ? { before: '', after: diskContent } : null,
        });
        setActiveTabId(filePath);
        return [...prev, tab];
      });
    },
    [activeTabId, fileSystem, refreshFileTreeForPath],
  );

  const openPreview = useCallback((url: string) => {
    const normalized = url.trim();
    if (!normalized) return;

    const id = previewTabId(normalized);
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === id);
      if (existing) {
        setActiveTabId(id);
        return prev;
      }
      setActiveTabId(id);
      return [...prev, createPreviewTab(normalized)];
    });
  }, []);

  const reloadPreview = useCallback((tabId?: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.kind !== 'preview') return t;
        if (tabId && t.id !== tabId) return t;
        return { ...t, previewReloadToken: t.previewReloadToken + 1 };
      }),
    );
  }, []);

  useTroveEventListeners({
    onFileChanged: ({ filePath, changeType }) => {
      void applyAgentFileChange(filePath, changeType);
    },
    onPreviewOpen: ({ url }) => {
      openPreview(url);
    },
    onPreviewReload: () => {
      reloadPreview();
    },
  });

  const openFile = useCallback(
    async (filePath: string) => {
      let shouldLoad = false;

      setTabs((prev) => {
        const existing = prev.find((t) => pathsEqual(t.filePath, filePath));
        if (existing) {
          setActiveTabId(existing.id);
          shouldLoad = existing.content === null;
          return prev;
        }

        setActiveTabId(filePath);
        shouldLoad = true;
        return [...prev, createTab(filePath)];
      });

      if (!shouldLoad) return;

      try {
        const content = await fileSystem.readFile(filePath);
        setTabs((prev) =>
          prev.map((t) =>
            pathsEqual(t.filePath, filePath)
              ? { ...t, content, isReadOnly: false, agentDiff: null }
              : t,
          ),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to read file';
        setTabs((prev) =>
          prev.map((t) =>
            pathsEqual(t.filePath, filePath)
              ? {
                  ...t,
                  content: `// Unable to open file: ${message}`,
                  isReadOnly: true,
                  isDirty: false,
                  agentDiff: null,
                }
              : t,
          ),
        );
      }
    },
    [fileSystem],
  );

  const closeTab = useCallback(
    (id: string) => {
      const tab = tabs.find((t) => t.id === id);
      if (
        tab?.kind === 'file' &&
        tab.isDirty &&
        !window.confirm(`Discard unsaved changes to ${tab.fileName}?`)
      ) {
        return;
      }

      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const closedIdx = prev.findIndex((t) => t.id === id);
          const fallback = next[Math.min(closedIdx, next.length - 1)];
          setActiveTabId(fallback?.id ?? null);
        }
        return next;
      });
    },
    [activeTabId, tabs],
  );

  const selectTab = useCallback((id: string) => {
    setActiveTabId(id);
  }, []);

  const updateTabContent = useCallback((id: string, content: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, content, isDirty: true, agentDiff: null } : t,
      ),
    );
  }, []);

  const saveActiveTab = useCallback(async () => {
    if (
      !activeTab ||
      activeTab.kind !== 'file' ||
      activeTab.content === null ||
      activeTab.isReadOnly
    ) {
      return;
    }

    await fileSystem.writeFile(activeTab.filePath, activeTab.content);
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTab.id ? { ...t, isDirty: false } : t)),
    );
  }, [activeTab, fileSystem]);

  const acceptAgentDiff = useCallback((id: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              content: t.agentDiff?.after ?? t.content,
              agentDiff: null,
              isDirty: false,
              contentRevision: t.contentRevision + 1,
            }
          : t,
      ),
    );
  }, []);

  const rejectAgentDiff = useCallback(
    async (id: string) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab?.agentDiff) return;

      try {
        await fileSystem.writeFile(tab.filePath, tab.agentDiff.before);
      } catch {
        return;
      }

      setTabs((prev) =>
        prev.map((t) =>
          t.id === id
            ? {
                ...t,
                content: tab.agentDiff!.before,
                agentDiff: null,
                isDirty: false,
                contentRevision: t.contentRevision + 1,
              }
            : t,
        ),
      );
      refreshFileTreeForPath(tab.filePath);
    },
    [fileSystem, refreshFileTreeForPath],
  );

  const acceptAllAgentDiffs = useCallback(() => {
    setTabs((prev) =>
      prev.map((t) =>
        t.agentDiff
          ? {
              ...t,
              content: t.agentDiff.after ?? t.content,
              agentDiff: null,
              isDirty: false,
              contentRevision: t.contentRevision + 1,
            }
          : t,
      ),
    );
  }, []);

  const rejectAllAgentDiffs = useCallback(async () => {
    const tabsWithDiff = tabsRef.current.filter((t) => t.agentDiff);
    if (tabsWithDiff.length === 0) return;

    const results = await Promise.all(
      tabsWithDiff.map(async (tab) => {
        try {
          await fileSystem.writeFile(tab.filePath, tab.agentDiff!.before);
          return tab;
        } catch {
          return null;
        }
      }),
    );

    const reverted = results.filter((t): t is EditorTab => t !== null);
    if (reverted.length === 0) return;

    const revertedIds = new Set(reverted.map((t) => t.id));
    setTabs((prev) =>
      prev.map((t) => {
        if (!revertedIds.has(t.id) || !t.agentDiff) return t;
        return {
          ...t,
          content: t.agentDiff.before,
          agentDiff: null,
          isDirty: false,
          contentRevision: t.contentRevision + 1,
        };
      }),
    );

    for (const tab of reverted) {
      refreshFileTreeForPath(tab.filePath);
    }
  }, [fileSystem, refreshFileTreeForPath]);

  const pendingAgentDiffCount = tabs.filter((t) => t.agentDiff !== null).length;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        void saveActiveTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveActiveTab]);

  useEffect(() => {
    const onSave = () => {
      void saveActiveTab();
    };
    window.addEventListener('trove:save-file', onSave);
    return () => window.removeEventListener('trove:save-file', onSave);
  }, [saveActiveTab]);

  const value = useMemo(
    () => ({
      tabs,
      activeTabId,
      activeTab,
      openFile,
      openPreview,
      reloadPreview,
      closeTab,
      selectTab,
      updateTabContent,
      saveActiveTab,
      acceptAgentDiff,
      rejectAgentDiff,
      acceptAllAgentDiffs,
      rejectAllAgentDiffs,
      pendingAgentDiffCount,
    }),
    [
      tabs,
      activeTabId,
      activeTab,
      openFile,
      openPreview,
      reloadPreview,
      closeTab,
      selectTab,
      updateTabContent,
      saveActiveTab,
      acceptAgentDiff,
      rejectAgentDiff,
      acceptAllAgentDiffs,
      rejectAllAgentDiffs,
      pendingAgentDiffCount,
    ],
  );

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error('useEditor must be used within EditorProvider');
  }
  return ctx;
}
