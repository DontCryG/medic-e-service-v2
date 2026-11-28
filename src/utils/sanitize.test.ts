import { describe, it, expect } from 'vitest';
import { escapeHtml, isSafeHttpUrl, toSafeHttpUrl } from './sanitize';

describe('sanitize utilities', () => {
  it('escapes HTML metacharacters to prevent stored XSS', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
    );
    expect(escapeHtml("A & B 'test'")).toBe('A &amp; B &#39;test&#39;');
  });

  it('accepts only http and https URLs', () => {
    expect(isSafeHttpUrl('https://sites.google.com/view/wiptown/medic')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:5173/avatar.png')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('  JAVASCRIPT:alert(1)  ')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('not-a-url')).toBe(false);
    expect(isSafeHttpUrl('')).toBe(false);
  });

  it('falls back when URL is unsafe', () => {
    expect(toSafeHttpUrl('javascript:alert(1)', 'https://example.com')).toBe('https://example.com');
    expect(toSafeHttpUrl('https://cdn.example.com/a.png', 'https://example.com')).toBe(
      'https://cdn.example.com/a.png'
    );
  });
});
