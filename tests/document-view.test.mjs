import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../dist/assets/local-workspace.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('  function documentFocusPanel('), source.indexOf('  function blankData('));
function view() {
  const local = { documentLocator: '', documentQuery: '', documentPage: 0 };
  const context = vm.createContext({ local, tag: value => `<span>${value}</span>`, esc: value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])), button: (text, action, attrs) => `<button data-action="${action}" ${attrs}>${text}</button>` });
  vm.runInContext(`${functions}\n globalThis.renderSegments = documentSegmentResults; globalThis.renderFocus = documentFocusPanel;`, context);
  return { local, render: context.renderSegments, focus: context.renderFocus };
}
const large = { segments: Array.from({ length: 3239 }, (_, i) => ({ locator: `段落 ${i + 3000}`, text: `正文测试片段 ${i + 3000}` })) };

test('large document renders at most 50 list fragments and states the total and pagination boundary', () => {
  const v = view(), html = v.render(large);
  assert.equal((html.match(/<article/g) || []).length, 50);
  assert.match(html, /总计 3239 个提取片段/); assert.match(html, /当前显示 1–50/);
  assert.match(html, /第 1 \/ 65 页/); assert.match(html, /不证明全文提取完整/);
  assert.doesNotMatch(html, /正文测试片段 3050/);
});

test('pagination reaches the last source fragment without rendering the preceding pages', () => {
  const v = view(); v.local.documentPage = 64;
  const html = v.render(large);
  assert.equal((html.match(/<article/g) || []).length, 39);
  assert.match(html, /当前显示 3201–3239/); assert.match(html, /正文测试片段 6238/);
  assert.doesNotMatch(html, /正文测试片段 3000/);
});

test('locator search scans every extracted fragment and ignores spacing in locator names', () => {
  const v = view(); v.local.documentQuery = '段落5030';
  const html = v.render(large);
  assert.match(html, /命中 1 处/); assert.match(html, /正文测试片段 5030/);
  assert.equal((html.match(/<article/g) || []).length, 1);
  assert.match(html, /data-locator="段落 5030"/);
});

test('direct evidence locator shows selected fragment and neighboring context, not thousands of rows', () => {
  const v = view(); v.local.documentLocator = '段落 5030';
  const html = v.focus(large);
  assert.match(html, /正文测试片段 5030/); assert.match(html, /正文测试片段 5029/); assert.match(html, /正文测试片段 5031/);
  assert.doesNotMatch(html, /正文测试片段 3000/); assert.match(html, /引用直接定位/);
  assert.equal((html.match(/<pre>/g) || []).length, 3);
});

test('no matches and stale locators are explicit and never replaced with a guessed excerpt', () => {
  const v = view(); v.local.documentQuery = '未出现的关键词';
  assert.match(v.render(large), /命中 0 处/); assert.match(v.render(large), /没有匹配片段/);
  v.local.documentLocator = '不存在的表格';
  assert.match(v.focus(large), /当前提取结果未找到/); assert.doesNotMatch(v.focus(large), /正文测试片段/);
});

test('table locators and original markup remain escaped literal source text', () => {
  const v = view(), doc = { segments: [{ locator: '表 59 · 行 36', text: '<script>unsafe()</script> 二级重大危险源' }] };
  v.local.documentQuery = '表59'; v.local.documentLocator = '表 59 · 行 36';
  for (const html of [v.render(doc), v.focus(doc)]) {
    assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>/);
    assert.match(html, /二级重大危险源/);
  }
});
