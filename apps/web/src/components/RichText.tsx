import { useMemo } from 'react';
import { renderRichText } from '../lib/richtext';

/**
 * Question text with Markdown and LaTeX. The HTML is produced and sanitized by
 * renderRichText, which the exam runner uses too, so what an author previews is
 * what a student sees.
 */
export function RichText({ text, className = '' }: { text: string; className?: string }) {
  const html = useMemo(() => renderRichText(text), [text]);
  return (
    <div
      className={`rich-text text-ink text-sm leading-relaxed ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
