import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ocrBinary = path.join(root, '.local-tools', 'mxz-ocr');
export const formats = ['pdf', 'docx', 'xlsx', 'txt', 'csv', 'json', 'png', 'jpg', 'jpeg', 'webp'];
export const maxUploadBytes = 15 * 1024 * 1024;
const MAX_CHARS = 180_000;
const MAX_SEGMENTS = 6000;

export function ocrStatus() { return { available: process.platform === 'darwin' && existsSync(ocrBinary), engine: 'Apple Vision · 本机识别' }; }

function finish(segments, warnings = [], candidates = {}, { maxChars = MAX_CHARS, maxSegments = MAX_SEGMENTS, sourcePartial = false } = {}) {
  let size = 0;
  const kept = [];
  let partial = false;
  for (const segment of segments) {
    const text = String(segment.text ?? '').replace(/\u0000/g, '').trim();
    if (!text) continue;
    if (kept.length >= maxSegments || size + text.length > maxChars) { partial = true; break; }
    size += text.length;
    kept.push({ locator: String(segment.locator), text });
  }
  if (partial) warnings.push('提取达到长度上限，当前文本不完整；请拆分原件后补充。');
  const allText = kept.map(s => s.text).join('\n');
  const versions = [...new Set(allText.match(/\bV\d+(?:\.\d+)*\b/gi) ?? [])].slice(0, 30);
  const dates = [...new Set(allText.match(/20\d{2}[-年/.]\d{1,2}[-月/.]\d{1,2}日?/g) ?? [])].slice(0, 60);
  return { status: kept.length ? 'parsed' : 'needs_ocr', segments: kept, warnings, candidates: { ...candidates, versions, dates, requiresHumanReview: true }, partial: sourcePartial || partial || warnings.some(w => /不完整|仅提取|仅OCR/.test(w)) };
}

async function ocr(file) {
  if (!ocrStatus().available) return { status: 'needs_ocr', segments: [], warnings: ['原件已保存；本机OCR尚未启用，请补充可检索文字或文字版文件。'], candidates: {} };
  const { stdout } = await runFile(ocrBinary, [file], { timeout: 35000, maxBuffer: 3 * 1024 * 1024 });
  const output = JSON.parse(stdout);
  return finish(output.segments, output.warnings);
}

export async function parseInline(file, name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!formats.includes(ext)) return { status: 'unsupported', segments: [], warnings: ['原件已保存；暂不支持此格式的内容提取。'], candidates: {} };
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return ocr(file);
  if (ext === 'pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(await readFile(file)), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
    const pdf = await task.promise;
    const segments = [], warnings = [], pagesWithoutText = [];
    try {
      if (pdf.numPages > 100) warnings.push('PDF仅提取前100页，当前文本不完整。');
      for (let n = 1; n <= Math.min(pdf.numPages, 100); n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        if (!content.items.some(item => typeof item.str === 'string' && item.str.trim())) pagesWithoutText.push(n);
        let line = '', lineNo = 0;
        for (const item of content.items) {
          if (typeof item.str !== 'string') continue;
          line += item.str + ' ';
          if (item.hasEOL || line.length > 1200) { segments.push({ locator: `第${n}页·行${++lineNo}`, text: line }); line = ''; }
        }
        if (line.trim()) segments.push({ locator: `第${n}页·行${++lineNo}`, text: line });
        page.cleanup();
      }
    } finally { await task.destroy(); }
    if (!segments.some(s => s.text.trim())) return ocr(file);
    if (pagesWithoutText.length) warnings.push(`第${pagesWithoutText.join('、')}页没有可提取文字，可能为空白或扫描页；混合PDF当前提取不完整，请单独上传扫描页识别并核对。`);
    return finish(segments, warnings);
  }
  if (ext === 'docx') {
    try {
      const { stdout } = await runFile('python3', [path.join(root, 'server', 'docx-text.py'), file], { timeout: 35000, maxBuffer: 8 * 1024 * 1024 });
      const result = JSON.parse(stdout);
      return finish(result.segments, result.warnings, { docx: result.metadata }, { maxChars: 600000, maxSegments: 12000, sourcePartial: result.partial });
    } catch (error) {
      const warning = error.code === 'ENOENT' ? 'DOCX本机流式解析需要Python 3；原件已保存，请安装运行环境后重新提取。' : error.killed ? 'DOCX内容提取超时或超过处理上限；原件已保留，请按章节拆分后补充。' : 'DOCX内容提取失败，可能是文件损坏、加密或超出安全处理范围；原件已保留。';
      return { status: 'parse_failed', segments: [], candidates: {}, warnings: [warning], partial: false };
    }
  }
  if (ext === 'xlsx' || ext === 'csv') {
    if (ext === 'csv') {
      try { new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file)); }
      catch { return { status: 'parse_failed', segments: [], warnings: ['CSV文字编码无法可靠识别，请转成UTF-8后重新上传；原件已保留。'], candidates: {} }; }
    }
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    if (ext === 'xlsx') await workbook.xlsx.readFile(file);
    else await workbook.csv.readFile(file, { parserOptions: { maxRows: 6001, ignoreEmpty: true } });
    const segments = [], warnings = [], tables = [];
    let truncatedCell = false;
    if (workbook.worksheets.length > 20) warnings.push('仅提取前20个工作表，文本不完整。');
    for (const sheet of workbook.worksheets.slice(0, 20)) {
      let rows = 0; const table = [];
      sheet.eachRow((row, number) => {
        if (++rows > 6000 || segments.length >= MAX_SEGMENTS) return;
        const values = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => { if (col <= 100) { const text = String(cell.text); if (text.length > 4000) truncatedCell = true; values.push(text.slice(0, 4000)); } });
        segments.push({ locator: `${sheet.name || '数据'}!第${number}行`, text: values.join(' | ') });
        if (table.length < 1000) table.push({ locator: segments.at(-1).locator, cells: values });
      });
      if (rows > 6000 || sheet.columnCount > 100 || segments.length >= MAX_SEGMENTS) warnings.push('工作表达到提取上限，内容不完整。');
      tables.push({ sheet: sheet.name, rows: table });
    }
    if (truncatedCell) warnings.push('部分单元格超过4000字，内容已截断，提取不完整。');
    return finish(segments, warnings, { tables });
  }
  const buffer = await readFile(file);
  let value;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) value = buffer.subarray(2).toString('utf16le');
  else value = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (value.includes('\uFFFD')) return { status: 'parse_failed', segments: [], warnings: ['文字编码无法可靠识别，请转成UTF-8后重新上传；原件已保留。'], candidates: {} };
  if (ext === 'json') { JSON.parse(value); }
  return finish(value.split(/\r?\n/).map((text, i) => ({ locator: `第${i + 1}行`, text })));
}

// Parse outside the HTTP process. A malformed or oversized archive cannot monopolize the service.
export function parseDocument(file, name) {
  return new Promise(resolve => {
    const child = fork(fileURLToPath(new URL('./parse-worker.mjs', import.meta.url)), [file, name], { execArgv: ['--max-old-space-size=384'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let ended = false;
    const finishOnce = value => { if (ended) return; ended = true; clearTimeout(timer); child.kill(); resolve(value); };
    const failure = message => finishOnce({ status: 'parse_failed', segments: [], candidates: {}, warnings: [message] });
    const timer = setTimeout(() => failure('内容提取超时；原件已保存，请拆分文件后补充。'), 45000);
    child.once('message', finishOnce);
    child.once('error', () => failure('解析程序无法启动；原件已保存。'));
    child.once('exit', () => failure('无法提取此文件内容；原件已保存，请核对格式、密码或文件完整性。'));
  });
}
