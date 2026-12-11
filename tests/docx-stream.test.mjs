import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../server/parsers.mjs';
import { Store } from '../server/store.mjs';

const run = promisify(execFile), temporary = await mkdtemp(path.join(tmpdir(), 'mxz-docx-stream-'));
after(() => rm(temporary, { recursive: true, force: true }));
const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const paragraph = value => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
const documentXml = body => `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${namespace}"><w:body>${body}</w:body></w:document>`;
const allText = result => result.segments.map(segment => segment.text).join('\n');
let sequence = 0;
async function fixture(body, { raw = false, extra = {} } = {}) {
  const base = path.join(temporary, `fixture-${++sequence}`), source = `${base}.json`, file = `${base}.docx`;
  await writeFile(source, JSON.stringify({ 'word/document.xml': raw ? body : documentXml(body), ...extra }));
  await run('python3', ['-c', 'import json,sys,zipfile\nwith open(sys.argv[1]) as f: parts=json.load(f)\nwith zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED) as archive:\n for name,text in parts.items(): archive.writestr(name,text)', source, file]);
  return file;
}

test('table row locators preserve Chinese cells, empty columns and multiple paragraphs without losing adjacent body text', async () => {
  const body = paragraph('前言 V3') + '<w:tbl><w:tr><w:tc>' + paragraph('建设单元') + '</w:tc><w:tc>' + paragraph('规模') + '</w:tc></w:tr><w:tr><w:tc>' + paragraph('原料罐区') + paragraph('二期') + '</w:tc><w:tc><w:p/></w:tc><w:tc>' + paragraph('100m³') + '</w:tc></w:tr></w:tbl>' + paragraph('正文末尾安全要求');
  const file = await fixture(body), before = await readFile(file), result = await parseDocument(file, 'design.docx');
  assert.equal(result.status, 'parsed'); assert.equal(result.partial, false);
  assert.equal(result.segments.find(segment => segment.locator === '段落1').text, '前言 V3');
  assert.equal(result.segments.find(segment => segment.locator === '表格1·行1').text, '建设单元 | 规模');
  assert.equal(result.segments.find(segment => segment.locator === '表格1·行2').text, '原料罐区\n二期 |  | 100m³');
  assert.equal(result.segments.at(-1).text, '正文末尾安全要求');
  assert.equal(result.candidates.docx.tables, 1); assert.equal(result.candidates.docx.tableRows, 2);
  assert.equal(new Set(result.segments.map(segment => segment.locator)).size, result.segments.length);
  assert.deepEqual(await readFile(file), before);
});

test('nested tables retain inner and outer evidence rows with distinct locators', async () => {
  const inner = '<w:tbl><w:tr><w:tc>' + paragraph('内表检验要求') + '</w:tc></w:tr></w:tbl>';
  const file = await fixture('<w:tbl><w:tr><w:tc>' + paragraph('外表建设单元') + inner + paragraph('外表补充要求') + '</w:tc></w:tr></w:tbl>');
  const result = await parseDocument(file, 'nested.docx');
  assert.equal(result.status, 'parsed'); assert.equal(result.partial, false);
  assert.equal(result.segments.find(segment => segment.locator === '表格2·行1').text, '内表检验要求');
  assert.equal(result.segments.find(segment => segment.locator === '表格1·行1').text, '外表建设单元\n外表补充要求');
  assert.equal(result.candidates.docx.tableRows, 2);
});

test('split text runs, tabs, breaks and XML entities preserve their visible text rather than formatting nodes', async () => {
  const file = await fixture('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>安全</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>要求</w:t><w:tab/><w:t>A&amp;B</w:t><w:br/><w:t>下一行</w:t></w:r></w:p>');
  const result = await parseDocument(file, 'runs.docx');
  assert.equal(result.segments[0].text, '安全要求\tA&B\n下一行');
  assert.equal(allText(result).includes('Heading1'), false);
});

test('Word strict namespace and alternate XML prefixes are recognized', async () => {
  const xml = documentXml(paragraph('严格格式正文')).replaceAll(namespace, 'http://purl.oclc.org/ooxml/wordprocessingml/main').replaceAll('w:', 'q:').replace('xmlns:w=', 'xmlns:q=');
  const result = await parseDocument(await fixture(xml, { raw: true }), 'strict.docx');
  assert.equal(result.status, 'parsed'); assert.equal(result.segments[0].text, '严格格式正文');
});

test('textboxes are preserved while drawings and auxiliary parts explicitly prevent full-coverage claims', async () => {
  const body = paragraph('正文') + '<w:p><w:r><w:pict><w:txbxContent>' + paragraph('文本框要求') + '</w:txbxContent></w:pict></w:r></w:p>';
  const file = await fixture(body, { extra: { 'word/header1.xml': '<w:hdr/>', 'word/footnotes.xml': '<w:footnotes/>' } });
  const result = await parseDocument(file, 'figures.docx');
  assert.equal(result.status, 'parsed'); assert.equal(result.partial, true);
  assert.match(allText(result), /文本框要求/);
  assert.equal(result.candidates.docx.textTruncated, false);
  assert.ok(result.warnings.some(warning => /图内文字未OCR/.test(warning)));
  assert.ok(result.warnings.some(warning => /页眉.*不完整/.test(warning)));
});

test('tracked deleted content and field instruction codes do not masquerade as current visible requirements', async () => {
  const body = '<w:p><w:r><w:t>保留要求</w:t></w:r><w:del><w:r><w:delText>已经删除</w:delText></w:r></w:del><w:r><w:instrText>INCLUDETEXT remote-location</w:instrText><w:t>字段显示值</w:t></w:r></w:p>';
  const result = await parseDocument(await fixture(body), 'changes.docx');
  assert.equal(allText(result), '保留要求字段显示值');
  assert.ok(result.warnings.some(warning => /修订删除/.test(warning)));
});

test('style-heavy XML larger than ten MB extracts end-of-document tables under a 64 MB Node heap', async () => {
  const style = '<w:rPr>' + '<w:rFonts w:ascii="Calibri" w:eastAsia="宋体"/><w:sz w:val="22"/>'.repeat(16) + '</w:rPr>';
  const paragraphXml = `<w:p><w:r>${style}<w:t>正文证据</w:t></w:r></w:p>`;
  const body = paragraphXml.repeat(11000) + '<w:tbl><w:tr><w:tc>' + paragraph('末表建设内容') + '</w:tc><w:tc>' + paragraph('末表容量') + '</w:tc></w:tr></w:tbl>' + paragraph('末尾重要要求');
  const file = await fixture(body);
  const modulePath = fileURLToPath(new URL('../server/parsers.mjs', import.meta.url));
  const script = `const {parseInline}=await import(process.argv[1]);const output=await parseInline(process.argv[2],'large.docx');console.log(JSON.stringify({status:output.status,partial:output.partial,metadata:output.candidates.docx,last:output.segments.at(-1),row:output.segments.find(segment=>segment.locator==='表格1·行1')}));`;
  const { stdout } = await run(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e', script, modulePath, file], { timeout: 45000, maxBuffer: 1024 * 1024 });
  const result = JSON.parse(stdout);
  assert.equal(result.status, 'parsed'); assert.equal(result.partial, false);
  assert.ok(result.metadata.xmlBytes > 10 * 1024 * 1024);
  assert.equal(result.metadata.textTruncated, false); assert.equal(result.metadata.bodyParagraphs, 11003);
  assert.equal(result.row.text, '末表建设内容 | 末表容量'); assert.equal(result.last.text, '末尾重要要求');
});

test('segment-count limit is explicit and does not silently claim the whole document was read', async () => {
  const file = await fixture(Array.from({ length: 12001 }, (_, index) => paragraph(`要求${index + 1}`)).join(''));
  const result = await parseDocument(file, 'segment-limit.docx');
  assert.equal(result.status, 'parsed'); assert.equal(result.partial, true);
  assert.equal(result.segments.length, 12000); assert.equal(result.candidates.docx.textTruncated, true);
  assert.ok(result.warnings.some(warning => /12000.*不完整/.test(warning)));
  assert.equal(result.segments.at(-1).locator, '段落12000');
});

test('oversized paragraph and table row are bounded and reported incomplete, including supplementary Unicode', async () => {
  for (const body of [paragraph('安全'.repeat(60000) + '尾部要求'), '<w:tbl><w:tr><w:tc>' + paragraph('🧯'.repeat(30000)) + '</w:tc><w:tc>' + paragraph('🧯'.repeat(30000)) + '</w:tc></w:tr></w:tbl>']) {
    const result = await parseDocument(await fixture(body), 'long-segment.docx');
    assert.equal(result.status, 'parsed'); assert.equal(result.partial, true);
    assert.ok(result.segments[0].text.length <= 100000);
    assert.equal(result.segments[0].text.includes('\uFFFD'), false);
    assert.equal(result.candidates.docx.textTruncated, true);
  }
});

test('total text cap retains a bounded prefix and marks missing later evidence partial', async () => {
  const body = Array.from({ length: 7 }, () => paragraph('安全'.repeat(50000))).join('') + paragraph('不应被假称读到的末尾');
  const result = await parseDocument(await fixture(body), 'total-limit.docx');
  assert.equal(result.partial, true); assert.equal(result.status, 'parsed');
  assert.equal(result.segments.reduce((sum, segment) => sum + segment.text.length, 0), 600000);
  assert.equal(allText(result).includes('不应被假称读到'), false);
});

test('DTD/entity declarations, malformed XML and wrong XML roots fail without reading external content', async () => {
  const external = path.join(temporary, 'external-secret.txt'); await writeFile(external, 'PRIVATE_TEST_VALUE');
  const evil = `<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY x SYSTEM "file://${external}">]><w:document xmlns:w="${namespace}"><w:body>${paragraph('&x;')}</w:body></w:document>`;
  for (const xml of [evil, documentXml(paragraph('不完整')).slice(0, -10), '<html><body>不是Word原件</body></html>']) {
    const file = await fixture(xml, { raw: true }), before = await readFile(file);
    const result = await parseDocument(file, 'malformed.docx');
    assert.equal(result.status, 'parse_failed'); assert.deepEqual(result.segments, []);
    assert.equal(JSON.stringify(result).includes('PRIVATE_TEST_VALUE'), false);
    assert.deepEqual(await readFile(file), before);
  }
});

test('oversized expanded XML is rejected from ZIP metadata before decompression', async () => {
  const file = path.join(temporary, 'expanded-limit.docx');
  await run('python3', ['-c', 'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED) as archive:\n with archive.open("word/document.xml","w") as output:\n  for n in range(65): output.write(b"x"*(1024*1024))', file]);
  const result = await parseDocument(file, 'expanded-limit.docx');
  assert.equal(result.status, 'parse_failed'); assert.deepEqual(result.segments, []);
  assert.ok(result.warnings.some(warning => /安全处理范围/.test(warning)));
});

test('parser metadata, table anchors and partial status persist through the existing document store and export', async () => {
  const file = await fixture(paragraph('正文要求') + '<w:tbl><w:tr><w:tc>' + paragraph('原料罐区') + '</w:tc></w:tr></w:tbl>', { extra: { 'word/header1.xml': '<w:hdr/>' } });
  const parsed = await parseDocument(file, 'persist.docx'), directory = path.join(temporary, 'store');
  let store = new Store(directory);
  let project, document;
  try {
    project = store.createProject({ name: '解析兼容性测试', site: '测试场所', city: '鄂尔多斯市', industry: '危险化学品' });
    const bytes = await readFile(file); await writeFile(path.join(store.blobs, 'test-original'), bytes);
    document = store.addDocument(project.id, { name: 'persist.docx', sha256: 'synthetic-parser-fixture', size: bytes.length, kind: 'design', status: 'processing', segments: [], warnings: [], candidates: {} }, 'test-original').document;
    store.updateDocument(project.id, document.id, parsed);
  } finally { store.close(); }
  store = new Store(directory);
  try {
    const restored = store.export(project.id, {}).documents.find(item => item.id === document.id);
    assert.equal(restored.status, 'parsed'); assert.equal(restored.partial, true);
    assert.deepEqual(restored.candidates.docx, parsed.candidates.docx);
    assert.deepEqual(restored.segments, parsed.segments);
    assert.equal(restored.segments.find(segment => segment.locator === '表格1·行1').text, '原料罐区');
  } finally { store.close(); }
});

test('missing Python runtime returns a useful parse failure while keeping the original untouched', async () => {
  const file = await fixture(paragraph('原件保留')), before = await readFile(file);
  const modulePath = fileURLToPath(new URL('../server/parsers.mjs', import.meta.url));
  const script = "const {parseInline}=await import(process.argv[1]);console.log(JSON.stringify(await parseInline(process.argv[2],'runtime.docx')));";
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script, modulePath, file], { env: { ...process.env, PATH: path.join(temporary, 'no-python') } });
  const result = JSON.parse(stdout);
  assert.equal(result.status, 'parse_failed'); assert.ok(result.warnings.some(warning => /Python 3/.test(warning)));
  assert.deepEqual(await readFile(file), before);
});
