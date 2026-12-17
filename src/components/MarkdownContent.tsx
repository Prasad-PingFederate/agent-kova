import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { sanitizeExternalUrl } from '../lib/agentEngine';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

export function MarkdownContent({ content, className = '' }: MarkdownContentProps) {
  return (
    <div className={`kova-prose min-w-0 max-w-full break-words ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const safeHref = href ? sanitizeExternalUrl(href) : null;
            if (!safeHref) {
              return <span className="underline decoration-dotted">{children}</span>;
            }
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="w-full max-w-full overflow-x-auto my-3 rounded-lg border border-zinc-200/80 dark:border-zinc-800">
              <table className="min-w-full !my-0">{children}</table>
            </div>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
