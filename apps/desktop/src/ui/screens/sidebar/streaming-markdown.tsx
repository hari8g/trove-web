import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import remarkGfm from 'remark-gfm';
import { Copy } from 'lucide-react';
import type { Components } from 'react-markdown';

export function StreamingMarkdown({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  if (!content) return null;

  if (isStreaming) {
    return (
      <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-fg-primary">
        {content}
      </pre>
    );
  }

  const components: Components = {
    code(props) {
      const { className, children } = props;
      const match = /language-(\w+)/.exec(className ?? '');
      const codeText = String(children).replace(/\n$/, '');

      if (match) {
        return (
          <div className="group relative mt-2 mb-2 overflow-hidden rounded-md">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-overlay px-3 py-1">
              <span className="font-mono text-xs text-fg-tertiary">{match[1]}</span>
              <CopyButton text={codeText} />
            </div>
            <SyntaxHighlighter
              language={match[1]}
              style={oneDark}
              customStyle={{
                margin: 0,
                borderRadius: 0,
                fontSize: 12,
                background: '#0F0F0F',
              }}
            >
              {codeText}
            </SyntaxHighlighter>
          </div>
        );
      }

      return (
        <code className="rounded bg-bg-overlay px-1 py-0.5 font-mono text-xs text-fg-primary">
          {children}
        </code>
      );
    },
    h3({ children }) {
      return <h3 className="mt-3 mb-1 text-sm font-semibold text-fg-primary">{children}</h3>;
    },
    p({ children }) {
      return <p className="mb-2 text-sm leading-relaxed text-fg-primary">{children}</p>;
    },
    a({ href, children }) {
      return (
        <a
          href={href}
          className="text-trove-blue hover:underline"
          target="_blank"
          rel="noopener noreferrer"
        >
          {children}
        </a>
      );
    },
    ul({ children }) {
      return (
        <ul className="mb-2 list-disc space-y-0.5 pl-4 text-sm text-fg-primary">{children}</ul>
      );
    },
    ol({ children }) {
      return (
        <ol className="mb-2 list-decimal space-y-0.5 pl-4 text-sm text-fg-primary">{children}</ol>
      );
    },
    blockquote({ children }) {
      return (
        <blockquote className="border-l-2 border-trove-blue/50 pl-3 text-fg-secondary italic">
          {children}
        </blockquote>
      );
    },
  };

  return (
    <div className="prose-trove text-sm leading-relaxed text-fg-primary">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="text-fg-tertiary transition-colors hover:text-fg-primary titlebar-no-drag"
    >
      {copied ? <span className="text-xs text-trove-green">Copied!</span> : <Copy size={11} />}
    </button>
  );
}
