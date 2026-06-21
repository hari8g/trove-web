import { DiffEditor, useMonaco } from '@monaco-editor/react';
import { useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor';
import { useTheme } from '../../components/theme-provider';
import { useElementSize } from '../../hooks/use-element-size';

const languageMap: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  jsx: 'javascriptreact',
  py: 'python',
  css: 'css',
  html: 'html',
  json: 'json',
  md: 'markdown',
};

function defineTroveThemes(monaco: typeof Monaco) {
  monaco.editor.defineTheme('trove-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0F0F0F',
      'editor.foreground': '#F0F0F0',
      'editorLineNumber.foreground': '#444444',
      'diffEditor.insertedTextBackground': '#3fb95055',
      'diffEditor.removedTextBackground': '#f8514955',
      'diffEditor.insertedLineBackground': '#3fb95022',
      'diffEditor.removedLineBackground': '#f8514922',
    },
  });
  monaco.editor.defineTheme('trove-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#FAFAFA',
      'editor.foreground': '#1A1A1A',
      'diffEditor.insertedTextBackground': '#2da44e33',
      'diffEditor.removedTextBackground': '#cf222e33',
      'diffEditor.insertedLineBackground': '#2da44e18',
      'diffEditor.removedLineBackground': '#cf222e18',
    },
  });
}

/** Monaco inline diff — used when layout is stable; InlineDiffView is the reliable fallback. */
export function MonacoDiffEditor({
  filePath,
  original,
  modified,
}: {
  filePath: string;
  original: string;
  modified: string;
}) {
  const monaco = useMonaco();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const diffRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const size = useElementSize(containerRef);

  const ext = filePath.split('.').pop() ?? '';
  const language = languageMap[ext] ?? 'plaintext';
  const theme = resolvedTheme === 'dark' ? 'trove-dark' : 'trove-light';

  useEffect(() => {
    if (!monaco) return;
    defineTroveThemes(monaco);
    monaco.editor.setTheme(theme);
  }, [monaco, theme]);

  useEffect(() => {
    const editor = diffRef.current;
    if (!editor || !editorReady) return;
    editor.layout({ width: size.width, height: size.height });
  }, [editorReady, size.width, size.height]);

  useEffect(() => {
    const editor = diffRef.current;
    if (!editor || !editorReady) return;
    const model = editor.getModel();
    if (!model) return;
    if (model.original.getValue() !== original) {
      model.original.setValue(original);
    }
    if (model.modified.getValue() !== modified) {
      model.modified.setValue(modified);
    }
  }, [original, modified, editorReady]);

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-bg-base">
      <DiffEditor
        height={Math.max(size.height, 1)}
        width={Math.max(size.width, 1)}
        language={language}
        original={original}
        modified={modified}
        theme={theme}
        options={{
          readOnly: true,
          renderSideBySide: false,
          fontSize: 13,
          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
          lineNumbers: 'on',
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          renderOverviewRuler: true,
          diffWordWrap: 'off',
        }}
        onMount={(editor) => {
          diffRef.current = editor;
          setEditorReady(true);
          const { width, height } = containerRef.current?.getBoundingClientRect() ?? {
            width: size.width,
            height: size.height,
          };
          editor.layout({ width: Math.max(width, 1), height: Math.max(height, 1) });
        }}
      />
    </div>
  );
}
