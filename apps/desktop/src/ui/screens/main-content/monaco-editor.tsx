import Editor, { useMonaco } from '@monaco-editor/react';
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
  rs: 'rust',
  go: 'go',
  md: 'markdown',
  json: 'json',
  css: 'css',
  html: 'html',
  yaml: 'yaml',
  yml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  toml: 'toml',
  sql: 'sql',
};

function defineTroveThemes(monaco: typeof Monaco) {
  monaco.editor.defineTheme('trove-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0F0F0F',
      'editor.foreground': '#F0F0F0',
      'editorCursor.foreground': '#4A90E2',
      'editor.lineHighlightBackground': '#1A1A1A',
      'editorLineNumber.foreground': '#444444',
      'editorLineNumber.activeForeground': '#888888',
      'editor.selectionBackground': '#4A90E240',
      'editor.inactiveSelectionBackground': '#4A90E220',
      'editorWidget.background': '#1A1A1A',
      'editorSuggestWidget.background': '#1A1A1A',
      'editorSuggestWidget.border': '#2E2E2E',
      'list.activeSelectionBackground': '#4A90E220',
      'list.hoverBackground': '#242424',
    },
  });

  monaco.editor.defineTheme('trove-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#FAFAFA',
      'editor.foreground': '#1A1A1A',
      'editorCursor.foreground': '#4A90E2',
      'editor.lineHighlightBackground': '#F0F0F0',
      'editorLineNumber.foreground': '#AAAAAA',
      'editorLineNumber.activeForeground': '#666666',
      'editor.selectionBackground': '#4A90E230',
      'editor.inactiveSelectionBackground': '#4A90E215',
      'editorWidget.background': '#FFFFFF',
      'editorSuggestWidget.background': '#FFFFFF',
      'editorSuggestWidget.border': '#E0E0E0',
      'list.activeSelectionBackground': '#4A90E220',
      'list.hoverBackground': '#F5F5F5',
    },
  });
}

export function MonacoEditor({
  filePath,
  value,
  contentRevision,
  readOnly,
  onChange,
}: {
  filePath: string;
  value: string;
  contentRevision: number;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  const monaco = useMonaco();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const size = useElementSize(containerRef);
  const isExternalUpdateRef = useRef(false);

  const ext = filePath.split('.').pop() ?? '';
  const language = languageMap[ext] ?? 'plaintext';
  const theme = resolvedTheme === 'dark' ? 'trove-dark' : 'trove-light';
  const canRender = size.width > 0 && size.height > 0;

  useEffect(() => {
    if (!monaco) return;
    defineTroveThemes(monaco);
    monaco.editor.setTheme(theme);
  }, [monaco, theme]);

  useEffect(() => {
    if (!editorReady || !editorRef.current || !canRender) return;
    editorRef.current.layout({ width: size.width, height: size.height });
  }, [editorReady, canRender, size.width, size.height]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !editorReady) return;
    const model = editor.getModel();
    if (!model) return;
    const current = model.getValue();
    if (current === value) return;
    isExternalUpdateRef.current = true;
    editor.setValue(value);
    isExternalUpdateRef.current = false;
  }, [value, contentRevision, editorReady]);

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-bg-base">
      {canRender && (
        <Editor
          key={`${filePath}-${contentRevision}`}
          height={size.height}
          width={size.width}
          language={language}
          value={value}
          theme={theme}
          options={{
            fontSize: 13,
            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
            fontLigatures: true,
            lineNumbers: 'on',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: 'off',
            tabSize: 2,
            insertSpaces: true,
            renderWhitespace: 'selection',
            bracketPairColorization: { enabled: true },
            readOnly: readOnly ?? false,
            smoothScrolling: true,
            cursorBlinking: 'expand',
            cursorSmoothCaretAnimation: 'on',
            renderLineHighlight: 'line',
            padding: { top: 8, bottom: 8 },
            scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
            automaticLayout: false,
          }}
          onMount={(editor) => {
            editorRef.current = editor;
            setEditorReady(true);
            editor.layout({ width: size.width, height: size.height });
          }}
          onChange={(nextValue) => {
            if (isExternalUpdateRef.current) return;
            onChange?.(nextValue ?? '');
          }}
        />
      )}
    </div>
  );
}
