import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import type { CitationHealthSummary, VerifiedCitation } from '@/types';
import { CitationBadge } from './CitationBadge';
import { parseMarkdownBlocks, tokenizeInlineContent } from './citationUtils';
import type { GetSnippetLinesFn } from './types';

export interface AgentAnswerRendererProps {
  content: string;
  citationHealth?: CitationHealthSummary;
  disableCitations?: boolean;
  getSnippetLines?: GetSnippetLinesFn;
  onJumpToCitation?: (citation: VerifiedCitation) => void;
}

interface CodeBlockCardProps {
  language: string;
  content: string;
}

function CodeBlockCard({ language, content }: CodeBlockCardProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        return;
      }
      await navigator.clipboard.writeText(content);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-md border border-border-subtle bg-bg-canvas">
      <div className="flex items-center justify-between border-b border-border-subtle bg-bg-elevated px-2.5 py-1">
        <span className="font-mono text-[10px] font-medium text-ink-secondary uppercase">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Code copied' : 'Copy code block'}
          className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-status-verified" aria-hidden="true" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-ink-primary">
        <code>{content}</code>
      </pre>
    </div>
  );
}

function renderInline(
  text: string,
  citationHealth: CitationHealthSummary | undefined,
  disableCitations: boolean,
  getSnippetLines: GetSnippetLinesFn | undefined,
  onJumpToCitation: ((citation: VerifiedCitation) => void) | undefined,
  keyPrefix: string,
  depth = 0,
): ReactNode[] {
  return tokenizeInlineContent(text, citationHealth, { disableCitations }).map((segment, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (segment.type) {
      case 'text':
        return <span key={key}>{segment.value}</span>;
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-ink-primary">
            {depth < 1 && segment.value.includes('`')
              ? renderInline(
                  segment.value,
                  citationHealth,
                  disableCitations,
                  getSnippetLines,
                  onJumpToCitation,
                  `${key}-b`,
                  depth + 1,
                )
              : segment.value}
          </strong>
        );
      case 'em':
        return (
          <em key={key}>
            {depth < 1 && segment.value.includes('`')
              ? renderInline(
                  segment.value,
                  citationHealth,
                  disableCitations,
                  getSnippetLines,
                  onJumpToCitation,
                  `${key}-i`,
                  depth + 1,
                )
              : segment.value}
          </em>
        );
      case 'code':
        return (
          <code
            key={key}
            className="rounded border border-border-subtle bg-bg-elevated px-1 py-0.5 font-mono text-[11px] text-ink-primary"
          >
            {segment.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={segment.href}
            target={segment.href.startsWith('http') ? '_blank' : undefined}
            rel={segment.href.startsWith('http') ? 'noopener noreferrer' : undefined}
            className="text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent focus-visible:outline-2 focus-visible:outline-accent"
          >
            {segment.label}
          </a>
        );
      case 'citation':
        return (
          <CitationBadge
            key={key}
            citation={segment.citation}
            getSnippetLines={getSnippetLines}
            onJumpToCitation={onJumpToCitation}
          />
        );
    }
  });
}

export function AgentAnswerRenderer({
  content,
  citationHealth,
  disableCitations = false,
  getSnippetLines,
  onJumpToCitation,
}: AgentAnswerRendererProps) {
  if (!content.trim()) {
    return null;
  }

  const blocks = parseMarkdownBlocks(content);
  let minHeadingLevel = Infinity;
  for (const block of blocks) {
    if (block.type === 'heading' && block.level < minHeadingLevel) {
      minHeadingLevel = block.level;
    }
  }
  const baseHeadingLevel = Number.isFinite(minHeadingLevel) ? minHeadingLevel : 2;

  return (
    <div className="space-y-3 text-[13px] leading-[1.65] text-ink-primary">
      {blocks.map((block, index) => {
        const key = `block-${index}`;
        switch (block.type) {
          case 'heading': {
            const inline = renderInline(
              block.text,
              citationHealth,
              disableCitations,
              getSnippetLines,
              onJumpToCitation,
              key,
            );
            if (block.level <= baseHeadingLevel) {
              return (
                <h3 key={key} className="mt-3 pt-0.5 text-[13px] font-semibold tracking-tight text-ink-primary">
                  {inline}
                </h3>
              );
            }
            return (
              <h4 key={key} className="mt-2 text-xs font-semibold text-ink-secondary">
                {inline}
              </h4>
            );
          }
          case 'code':
            return <CodeBlockCard key={key} language={block.language} content={block.content} />;
          case 'blockquote':
            return (
              <blockquote
                key={key}
                className="border-l-2 border-accent/60 bg-bg-elevated px-3 py-2 text-ink-secondary"
              >
                {block.lines.map((line, lineIdx) => (
                  <p key={`${key}-q-${lineIdx}`} className="m-0">
                    {renderInline(
                      line,
                      citationHealth,
                      disableCitations,
                      getSnippetLines,
                      onJumpToCitation,
                      `${key}-q-${lineIdx}`,
                    )}
                  </p>
                ))}
              </blockquote>
            );
          case 'list':
            if (block.ordered) {
              return (
                <ol key={key} className="my-1.5 ml-4 list-decimal space-y-1.5 text-ink-primary">
                  {block.items.map((item, itemIdx) => (
                    <li key={`${key}-li-${itemIdx}`}>
                      {renderInline(
                        item,
                        citationHealth,
                        disableCitations,
                        getSnippetLines,
                        onJumpToCitation,
                        `${key}-li-${itemIdx}`,
                      )}
                    </li>
                  ))}
                </ol>
              );
            }
            return (
              <ul key={key} className="my-1.5 ml-4 list-disc space-y-1.5 text-ink-primary">
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-li-${itemIdx}`}>
                    {renderInline(
                      item,
                      citationHealth,
                      disableCitations,
                      getSnippetLines,
                      onJumpToCitation,
                      `${key}-li-${itemIdx}`,
                    )}
                  </li>
                ))}
              </ul>
            );
          case 'hr':
            return <hr key={key} className="my-3 border-border-subtle" />;
          case 'paragraph':
            return (
              <p key={key} className="m-0 break-words">
                {renderInline(
                  block.text,
                  citationHealth,
                  disableCitations,
                  getSnippetLines,
                  onJumpToCitation,
                  key,
                )}
              </p>
            );
        }
      })}
    </div>
  );
}
