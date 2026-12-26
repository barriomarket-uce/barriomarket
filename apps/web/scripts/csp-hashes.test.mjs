// @vitest-environment node
import { expect, test } from 'vitest';
import { inlineScriptHashes, nginxMap } from './csp-hashes.mjs';

// Example of the CSP specification
const HASH = "'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='";

test('hashes the inline scripts, once each, and not the files', () => {
  const html = `<script>alert('Hello, world.');</script><script src="/a.js" async=""></script><script id="x">alert('Hello, world.');</script>`;
  expect(inlineScriptHashes(html)).toEqual([HASH]);
});

test('each page has its own hashes', () => {
  const map = nginxMap({ '/a.html': "<script>alert('Hello, world.');</script>", '/b.html': '<p>x</p>' });
  expect(map).toContain(`  "/a.html" "${HASH}";`);
  expect(map).toContain('  "/b.html" "";');
});

test.each(['<p style="color:red">', '<style>p{}</style>', '<p onclick="x()">'])('%s fails the build', (html) => {
  expect(() => nginxMap({ '/a.html': html })).toThrow('which the CSP blocks');
});

test('text that looks like an attribute inside a script is not one', () => {
  expect(() => nginxMap({ '/a.html': '<script>x = "<p style=\\"a\\">"</script>' })).not.toThrow();
});
