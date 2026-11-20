import MarkdownIt from 'markdown-it';
import katex from 'katex';
import DOMPurify from 'dompurify';

/**
 * Renders question text: Markdown with $inline$ and $$display$$ LaTeX.
 *
 * One function serves the editor preview and the exam runner, which is what
 * makes "renders identically in both" true by construction rather than by
 * keeping two renderers in step.
 *
 * Question text is authored by staff and shown to students, so it is treated as
 * untrusted: raw HTML is off in Markdown, images and links are off (an exam
 * page must never fetch from, or send a student to, anywhere else), KaTeX runs
 * with trust disabled, and the final HTML is sanitized again before use.
 * KaTeX and its fonts are bundled by Vite, so nothing is fetched from a CDN on
 * an offline exam LAN.
 */

const md = new MarkdownIt({ html: false, linkify: false, breaks: true });
md.disable(['image', 'link', 'autolink', 'reference']);

interface MathSpan {
  tex: string;
  display: boolean;
}

// Private-use code points cannot appear in typed question text, so a
// placeholder can never collide with author content.
const OPEN = '';
const CLOSE = '';
const PLACEHOLDER = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g');

/**
 * Pulls math out before Markdown sees it, because Markdown would otherwise
 * read the underscores and asterisks of LaTeX as emphasis.
 *
 * An inline `$` opens math only when followed by a non-space and closes only
 * when preceded by one and not followed by a digit, so "costs $5 and $10" stays
 * plain text. `\$` is a literal dollar sign.
 */
export function extractMath(source: string): { text: string; spans: MathSpan[] } {
  const spans: MathSpan[] = [];
  const stash = (tex: string, display: boolean): string => {
    spans.push({ tex, display });
    return `${OPEN}${spans.length - 1}${CLOSE}`;
  };

  let text = source.replace(/\\\$/g, '');
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => stash(tex.trim(), true));
  text = text.replace(/\$(?=\S)((?:[^$\n]|\\\$)+?)(?<=\S)\$(?!\d)/g, (_m, tex: string) =>
    stash(tex, false),
  );
  return { text: text.replace(//g, '$'), spans };
}

function renderMath({ tex, display }: MathSpan): string {
  return katex.renderToString(tex.replace(//g, '\\$'), {
    displayMode: display,
    throwOnError: false, // a typo shows the source in red instead of breaking the page
    trust: false,
    strict: 'ignore',
    output: 'html',
  });
}

export function renderRichText(source: string): string {
  const { text, spans } = extractMath(source);
  const html = md.render(text).replace(PLACEHOLDER, (_m, i: string) => {
    const span = spans[Number(i)];
    return span ? renderMath(span) : '';
  });

  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'img', 'a'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick'],
  });
}
