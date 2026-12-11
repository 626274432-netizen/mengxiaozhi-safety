import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseDocument, ocrStatus } from '../server/parsers.mjs';

const run = promisify(execFile);
const temporary = await mkdtemp(path.join(tmpdir(), 'mxz-parser-tests-'));
after(() => rm(temporary, { recursive: true, force: true }));
async function fixture(name, data) { const file = path.join(temporary, name); await writeFile(file, data); return file; }
const textOf = output => output.segments.map(segment => segment.text).join('\n');
function hasReliableLocations(output) {
  assert.ok(output.segments.length > 0);
  assert.ok(output.segments.every(segment => typeof segment.locator === 'string' && segment.locator.length > 0 && typeof segment.text === 'string' && segment.text.length > 0));
  assert.equal(new Set(output.segments.map(segment => segment.locator)).size, output.segments.length);
}

function smallPdf(lines, withBlankPage = false) {
  const escape = text => text.replace(/[\\()]/g, value => '\\' + value);
  const content = lines.map((text, i) => `BT /F1 16 Tf 50 ${760 - i * 40} Td (${escape(text)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    withBlankPage ? '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>' : '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  if (withBlankPage) objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>');
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test('UTF-8 text keeps original row anchors, Chinese text, date and revision candidates', async () => {
  const file = await fixture('policy.txt', '\uFEFF操作规程 V3.0\n\n培训日期：2026-10-18\n人员：张明');
  const output = await parseDocument(file, 'policy.txt');
  assert.equal(output.status, 'parsed');
  assert.equal(output.segments.find(segment => segment.locator === '第3行').text, '培训日期：2026-10-18');
  assert.match(textOf(output), /人员：张明/);
  assert.ok(output.candidates.versions.includes('V3.0'));
  assert.equal(output.partial, false);
  hasReliableLocations(output);
});

test('UTF-16LE BOM text is decoded rather than misidentified as an image', async () => {
  const file = await fixture('utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('培训记录\r\n版本 V2', 'utf16le')]));
  const output = await parseDocument(file, 'utf16.txt');
  assert.equal(output.status, 'parsed');
  assert.match(textOf(output), /培训记录/);
  assert.equal(output.segments[1].locator, '第2行');
});

test('invalid text encoding and malformed JSON fail explicitly while originals remain unchanged', async () => {
  for (const [name, bytes] of [['bad-encoding.txt', Buffer.from([0xc3, 0x28, 0xff])], ['invalid.json', Buffer.from('{not-valid-json')]]) {
    const file = await fixture(name, bytes);
    const output = await parseDocument(file, name);
    assert.equal(output.status, 'parse_failed');
    assert.equal(output.segments.length, 0);
    assert.deepEqual(await readFile(file), bytes);
    assert.ok(output.warnings.some(warning => /保留|保存/.test(warning)));
  }
});

test('unsupported formats remain unsupported and do not convert a filename into success', async () => {
  const bytes = Buffer.from('<html><script>throw new Error("not executable")</script></html>');
  const file = await fixture('unsupported.html', bytes);
  const output = await parseDocument(file, 'unsupported.html');
  assert.equal(output.status, 'unsupported');
  assert.equal(output.segments.length, 0);
  assert.deepEqual(await readFile(file), bytes);
});

test('large multi-line text reports partial extraction and retains valid source anchors', async () => {
  const file = await fixture('large.txt', Array.from({ length: 7000 }, (_, i) => `第${i + 1}条：` + '安全培训记录'.repeat(8)).join('\n'));
  const output = await parseDocument(file, 'large.txt');
  assert.equal(output.status, 'parsed');
  assert.equal(output.partial, true);
  assert.ok(output.warnings.some(warning => /不完整|上限/.test(warning)));
  assert.ok(output.segments.length < 7000);
  assert.equal(output.segments[0].locator, '第1行');
  hasReliableLocations(output);
});

test('a text PDF extracts actual text with page-based locations', async () => {
  const file = await fixture('training.pdf', smallPdf(['SOP VERSION V3', 'TRAINING DATE 2026-10-18', 'EMPLOYEE E001']));
  const output = await parseDocument(file, 'training.pdf');
  assert.equal(output.status, 'parsed');
  assert.match(textOf(output), /SOP VERSION V3/);
  assert.match(textOf(output), /EMPLOYEE E001/);
  assert.ok(output.segments.every(segment => /^第1页/.test(segment.locator)));
  hasReliableLocations(output);
});

test('a PDF containing pages without text cannot silently claim complete extraction', async () => {
  const file = await fixture('mixed.pdf', smallPdf(['POLICY V3'], true));
  const output = await parseDocument(file, 'mixed.pdf');
  assert.equal(output.status, 'parsed');
  assert.match(textOf(output), /POLICY V3/);
  assert.equal(output.partial, true);
  assert.ok(output.warnings.some(warning => /2.*页|第2页/.test(warning)));
});

test('a genuine DOCX archive retains paragraph evidence and Chinese content', async () => {
  const directory = path.join(temporary, 'docx-parts');
  await mkdir(path.join(directory, 'word'), { recursive: true });
  await mkdir(path.join(directory, '_rels'), { recursive: true });
  await writeFile(path.join(directory, '[Content_Types].xml'), '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  await writeFile(path.join(directory, '_rels/.rels'), '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  await writeFile(path.join(directory, 'word/document.xml'), '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>规程修订 V3.0</w:t></w:r></w:p><w:p><w:r><w:t>启用前应完成受影响人员培训。</w:t></w:r></w:p></w:body></w:document>');
  const file = path.join(temporary, 'procedure.docx');
  await run('/usr/bin/zip', ['-q', file, '[Content_Types].xml', '_rels/.rels', 'word/document.xml'], { cwd: directory });
  const output = await parseDocument(file, 'procedure.docx');
  assert.equal(output.status, 'parsed');
  assert.equal(output.segments.find(segment => segment.locator === '段落2').text, '启用前应完成受影响人员培训。');
  assert.match(textOf(output), /规程修订 V3.0/);
  hasReliableLocations(output);
});

test('CSV preserves quoted comma fields and row evidence', async () => {
  const file = await fixture('training.csv', '\uFEFF员工编号,姓名,版本,说明\nE001,张明,V3,"复训,已考核"\nE002,李工,V3,待核实\n');
  const output = await parseDocument(file, 'training.csv');
  assert.equal(output.status, 'parsed');
  const evidence = output.segments.find(segment => /E001/.test(segment.text));
  assert.match(evidence.locator, /!第2行$/);
  assert.match(evidence.text, /张明/);
  assert.match(evidence.text, /复训,已考核/);
  hasReliableLocations(output);
});

test('invalid CSV encoding must not report reliable parsed evidence', async () => {
  const file = await fixture('garbled.csv', Buffer.concat([Buffer.from('id,name\nE001,'), Buffer.from([0xff, 0xfe, 0xc3, 0x28])]));
  const output = await parseDocument(file, 'garbled.csv');
  assert.equal(output.status, 'parse_failed', '乱码 CSV 不能用 parsed 状态提供证据');
  assert.equal(output.segments.length, 0);
});

test('XLSX evidence identifies the worksheet and actual row', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('受影响人员');
  sheet.addRow(['员工编号', '姓名', '规程版本']);
  sheet.getRow(4).values = ['E001', '张明', 'V3.0'];
  const file = path.join(temporary, 'roster.xlsx');
  await workbook.xlsx.writeFile(file);
  const output = await parseDocument(file, 'roster.xlsx');
  assert.equal(output.status, 'parsed');
  assert.equal(output.segments.find(segment => segment.locator === '受影响人员!第4行').text, 'E001 | 张明 | V3.0');
  assert.ok(output.candidates.tables[0].rows.some(row => row.locator === '受影响人员!第4行'));
  hasReliableLocations(output);
});

test('long worksheet cells mark extraction partial rather than silently dropping the tail', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('长制度');
  sheet.addRow(['规定'.repeat(2500) + '关键尾部要求']);
  const file = path.join(temporary, 'long-cell.xlsx');
  await workbook.xlsx.writeFile(file);
  const output = await parseDocument(file, 'long-cell.xlsx');
  assert.equal(output.status, 'parsed');
  if (!textOf(output).includes('关键尾部要求')) {
    assert.equal(output.partial, true, '任何被截去的业务要求都必须显式标记提取不完整');
    assert.ok(output.warnings.some(warning => /不完整|上限|截/.test(warning)));
  }
});

test('fake PDF/DOCX/XLSX extensions fail without executing payload or damaging original files', async () => {
  const sentinel = path.join(temporary, 'should-not-exist');
  const payload = Buffer.from(`#!/bin/sh\ntouch '${sentinel}'\nnot a document`);
  for (const extension of ['pdf', 'docx', 'xlsx']) {
    const name = `fake.${extension}`;
    const file = await fixture(name, payload);
    const output = await parseDocument(file, name);
    assert.equal(output.status, 'parse_failed', name);
    assert.equal(output.segments.length, 0);
    assert.deepEqual(await readFile(file), payload);
  }
  await assert.rejects(stat(sentinel), { code: 'ENOENT' });
});

test('real PNG OCR produces image evidence when the local OCR engine is enabled', { skip: !ocrStatus().available ? 'Apple Vision OCR binary not enabled on this host' : false }, async () => {
  const source = `import AppKit
import PDFKit
let image = NSImage(size: NSSize(width: 1500, height: 400))
image.lockFocus()
NSColor.white.setFill()
NSBezierPath(rect: NSRect(x: 0, y: 0, width: 1500, height: 400)).fill()
let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.boldSystemFont(ofSize: 64), .foregroundColor: NSColor.black]
("SOP V3 TRAINING COMPLETE" as NSString).draw(at: NSPoint(x: 60, y: 220), withAttributes: attrs)
("EMPLOYEE E001" as NSString).draw(at: NSPoint(x: 60, y: 100), withAttributes: attrs)
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
let pdf = PDFDocument()
pdf.insert(PDFPage(image: image)!, at: 0)
pdf.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
`;
  const script = await fixture('draw-ocr-fixture.swift', source);
  const file = path.join(temporary, 'training-image.png');
  const scan = path.join(temporary, 'scan.pdf');
  await run('/usr/bin/swift', [script, file, scan], { timeout: 60000 });
  const output = await parseDocument(file, 'training-image.png');
  assert.equal(output.status, 'parsed');
  assert.match(textOf(output), /TRAINING/);
  assert.match(textOf(output), /E001/);
  assert.ok(output.segments.every(segment => /^图片·OCR行/.test(segment.locator)));
  assert.ok(output.warnings.some(warning => /OCR|人工/.test(warning)));
  hasReliableLocations(output);
  const scanned = await parseDocument(scan, 'scan.pdf');
  assert.equal(scanned.status, 'parsed');
  assert.match(textOf(scanned), /E001/);
  assert.ok(scanned.segments.every(segment => /^第1页·OCR行/.test(segment.locator)));
  hasReliableLocations(scanned);
});
