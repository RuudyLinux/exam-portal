import { describe, expect, it } from 'vitest';
import { extractMath, renderRichText } from './richtext';

describe('extractMath', () => {
  it('finds inline and display math', () => {
    const { spans } = extractMath('Let $x^2$ be given.\n\n$$\\frac{a}{b}$$');
    expect(spans).toEqual([
      { tex: '\\frac{a}{b}', display: true },
      { tex: 'x^2', display: false },
    ]);
  });

  it('leaves currency alone', () => {
    expect(extractMath('It costs $5 and then $10 more.').spans).toHaveLength(0);
  });

  it('treats an escaped dollar as text', () => {
    const { text, spans } = extractMath('Pay \\$5 or \\$6');
    expect(spans).toHaveLength(0);
    expect(text).toBe('Pay $5 or $6');
  });

  it('keeps underscores inside math away from Markdown emphasis', () => {
    expect(extractMath('$a_1 + a_2$').text).not.toMatch(/_/);
  });
});

describe('renderRichText', () => {
  it('renders math with KaTeX markup', () => {
    const html = renderRichText('Find $x^2$.');
    expect(html).toContain('class="katex"');
  });

  it('renders Markdown emphasis and lists', () => {
    const html = renderRichText('**bold** and *em*\n\n- one\n- two');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<li>one</li>');
  });

  it('does not let underscores in LaTeX become emphasis', () => {
    const html = renderRichText('$a_1 + a_2$');
    expect(html).not.toContain('<em>');
    expect(html).toContain('class="katex"');
  });

  it('is deterministic, so editor preview and runner match', () => {
    const q = 'Evaluate $\\int_0^1 x\\,dx$ and **explain**.';
    expect(renderRichText(q)).toBe(renderRichText(q));
  });

  it('shows a bad formula as an error instead of throwing', () => {
    expect(() => renderRichText('$\\notacommand{$')).not.toThrow();
  });

  describe('treats authored text as untrusted', () => {
    it.each([
      ['script tags', '<script>alert(1)</script>hello'],
      ['inline handlers', '<img src=x onerror=alert(1)>'],
      ['iframes', '<iframe src="https://evil.example"></iframe>'],
      ['javascript links', '[click](javascript:alert(1))'],
      ['markdown images', '![x](https://evil.example/t.png)'],
      ['html in math', '$\\href{javascript:alert(1)}{x}$'],
    ])('neutralizes %s', (_label, input) => {
      // Parse the result: escaped text such as "&lt;img onerror=...&gt;" is
      // harmless, so the test looks for real elements and attributes.
      const root = document.createElement('div');
      root.innerHTML = renderRichText(input);
      expect(root.querySelector('script, iframe, object, embed, img, a, form')).toBeNull();
      for (const el of root.querySelectorAll('*')) {
        for (const attr of el.getAttributeNames()) {
          expect(attr.startsWith('on')).toBe(false);
          expect(attr === 'href' || attr === 'src').toBe(false);
        }
      }
    });
  });
});
