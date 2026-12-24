import { describe, it, expect } from 'vitest';
import { safeHtml } from '../../src/lib/safeHtml.js';

describe('safeHtml', () => {
  it('keeps museum formatting and links', () => {
    expect(safeHtml('A<br><br><i>b</i> &amp; <em class="x">c</em>')).toBe('A<br><br><i>b</i> &amp; <em>c</em>');
    expect(safeHtml('see <a href="http://x.org/a#b?c=1&d=2" target="_blank">here</a>.'))
      .toBe('see <a href="http://x.org/a#b?c=1&d=2" target="_blank" rel="noopener noreferrer nofollow">here</a>.');
    expect(safeHtml(null)).toBe('');
  });

  it('neutralises anything that could run', () => {
    for (const evil of [
      '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<b onclick="alert(1)">x</b>', '<svg/onload=alert(1)>',
      '<a href="javascript:alert(1)">x</a>', '<a href="https://x.org" onclick="alert(1)">x</a>',
      '<a href="https://x.org/&quot; onmouseover=&quot;alert(1)">x</a>', `<a href='https://x.org/"onmouseover="alert(1)'>x</a>`,
      '<br onload=alert(1)>', '<span style="position:fixed">x</span>', '<iframe src="https://x.org"></iframe>',
      '<a href="https://x.org"><img src=x onerror=alert(1)></a>', '<<script>script>alert(1)<</script>/script>',
    ]) {
      const tags = safeHtml(evil).match(/<[^>]*>/g) || [];
      for (const tag of tags) {
        expect(tag).toMatch(/^<(\/?(br|p|i|em|b|strong|u|sub|sup|span|a)|a href="https?:\/\/[^"<>]*" target="_blank" rel="noopener noreferrer nofollow")>$/);
      }
    }
  });
});
