import http from 'node:http';
import { randomBytes, createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, fail } from './store.mjs';
import { formats, maxUploadBytes, ocrStatus, parseDocument } from './parsers.mjs';
import { getAIStatus, analyzeDocument } from './harness.mjs';
import { readSourceLibrary } from './legal-review.mjs';

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contentTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const documentKinds = new Set(['policy', 'procedure', 'roster', 'training', 'regulatory', 'design', 'environment', 'permit', 'other']);
const idPattern = '[a-f0-9-]{36}';
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function createApp({ dataDir = process.env.MXZ_DATA_DIR || path.join(directory, '.local-data'), env = process.env } = {}) {
  const store = new Store(dataDir);
  const sessions = new Map();
  let activeUploads = 0;
  const capabilities = () => { const model = getAIStatus({ env }); return { localOnly: true, singleOperator: true, modelConfigured: model.configured, model, formats, maxUploadBytes, ocr: ocrStatus(), rules: ['SOP-TRAINING-1.0'], governmentReporting: false, monthlyLegalUpdates: false, legalCitationExtraction: true, legalVersionComparison: true, automaticLegalSearch: false }; };
  const snapshot = id => store.snapshot(id, capabilities());
  const json = (res, status, value, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(JSON.stringify(value)); };
  async function readBody(req, limit) {
    if (Number(req.headers['content-length']) > limit) throw fail(413, 'BODY_TOO_LARGE', '文件或请求超过本地版大小限制。');
    const chunks = []; let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > limit) throw fail(413, 'BODY_TOO_LARGE', '文件或请求超过本地版大小限制。');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function jsonBody(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415, 'JSON_REQUIRED', '请发送JSON数据。');
    try { const value = JSON.parse((await readBody(req, 650000)).toString('utf8')); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
    catch (error) { if (error.status) throw error; throw fail(400, 'INVALID_JSON', '请求不是有效JSON对象。'); }
  }
  async function receiveDocument(projectId, name, kind, mime, buffer) {
    store.project(projectId);
    if (typeof name !== 'string' || !name.trim() || name.length > 250 || /[\x00-\x1f\x7f]/.test(name)) throw fail(422, 'INVALID_FILENAME', '文件名无效或过长。');
    name = name.replaceAll('\\', '/').split('/').pop();
    if (!name || name === '.' || name === '..') throw fail(422, 'INVALID_FILENAME', '请使用有效文件名。');
    if (!documentKinds.has(kind)) throw fail(422, 'INVALID_KIND', '请选择有效资料类型。');
    if (!buffer.length || buffer.length > maxUploadBytes) throw fail(413, 'INVALID_FILE_SIZE', '请选择非空且不超过15MB的文件。');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const existing = store.duplicate(projectId, sha256);
    if (existing) {
      store.audit(projectId, 'document.duplicate_received', { documentId: existing.id, receivedName: name, receivedKind: kind });
      return { document: existing, duplicate: true };
    }
    const blob = randomUUID();
    const blobPath = path.join(store.blobs, blob);
    await writeFile(blobPath, buffer, { flag: 'wx', mode: 0o600 });
    let record;
    try { record = store.addDocument(projectId, { name, kind, mime: String(mime || 'application/octet-stream').slice(0, 100), size: buffer.length, sha256, status: 'processing', segments: [], warnings: [], candidates: {} }, blob); }
    catch (error) { await unlink(blobPath).catch(() => {}); throw error; }
    if (record.duplicate) { await unlink(blobPath).catch(() => {}); return record; }
    const parsed = await parseDocument(blobPath, name);
    return { document: store.updateDocument(projectId, record.document.id, parsed), duplicate: false };
  }
  async function example() {
    const project = store.createProject({ name: '北疆化工 · 虚构体验企业', site: '体验装置一车间（虚构）', industry: '危险化学品', city: '鄂尔多斯市' });
    const files = [
      ['01-规程变更管理制度.txt', 'policy', '虚构体验资料，请勿用于实际安全决策。\n第12条：规程修订后，受影响人员应在新规程启用前完成对应版本培训并考核通过。\n适用范围：体验装置一车间操作人员。'],
      ['02-投料操作规程V3.txt', 'procedure', '虚构体验资料。\n规程编号：SOP-101；版本：V3；启用日期：2026-10-01；当前已启用。\n操作内容：按本规程的已确认步骤执行投料作业（教学样本，不构成操作指导）。'],
      ['03-受影响人员名单.csv', 'roster', '人员编号,姓名,岗位\nP001,张晓明,一车间操作员\nP002,李晓红,一车间操作员\n'],
      ['04-培训台账.csv', 'training', '记录编号,人员编号,姓名,规程版本,培训日期,考核\nT001,P001,张晓明,V3,2026-09-28,通过\n'],
    ];
    const docs = [];
    for (const [name, kind, value] of files) docs.push((await receiveDocument(project.id, name, kind, name.endsWith('csv') ? 'text/csv' : 'text/plain', Buffer.from(value))).document);
    const item = store.createCase(project.id, 'SOP-101投料规程V3启用 · 体验工作');
    const [policy, procedure, roster, training] = docs;
    store.updateCase(project.id, item.id, { expectedRevision: item.revision, data: {
      ...item.data, applicability: 'applicable', procedureNumber: 'SOP-101', version: 'V3', effectiveDate: '2026-10-01', inUse: true,
      policyDocumentId: policy.id, policyLocator: policy.segments[1]?.locator || '', requirementConfirmed: true, beforeUseRequired: true, assessmentRequired: true,
      procedureDocumentId: procedure.id, procedureLocator: procedure.segments[1]?.locator || '', rosterDocumentId: roster.id, rosterLocator: roster.segments[0]?.locator || '',
      people: [{ id: 'P001', name: '张晓明' }, { id: 'P002', name: '李晓红' }],
      training: [{ id: 'T001', personId: 'P001', version: 'V3', date: '2026-09-28', passed: true, documentId: training.id, locator: training.segments[1]?.locator || '' }],
      coverage: { status: 'complete', from: '2026-09-01', to: '2026-10-19', sourceDocumentIds: [training.id, roster.id], note: '虚构样本：假设已核对一车间SOP-101 V3所列2名受影响人员在此期间的全部培训台账；尚缺P002匹配记录。' },
      businessStatus: 'closed', notes: '虚构体验。业务已闭环，培训关联材料仍缺1人。可上传examples/05-补充培训记录.csv，关联P002后观察当前材料变化和历史时点问题。',
    } });
    return { project, snapshot: snapshot(project.id) };
  }
  const server = http.createServer(async (req, res) => {
    try {
      const port = server.address()?.port;
      const host = req.headers.host;
      if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host)) throw fail(403, 'HOST_REJECTED', '仅允许本机工作空间地址。');
      const origin = `http://${host}`;
      if (req.headers.origin && req.headers.origin !== origin) throw fail(403, 'ORIGIN_REJECTED', '此请求不来自本机工作空间页面。');
      const url = new URL(req.url, origin);
      const pathname = url.pathname;
      const openingHome = req.method === 'GET' && ['/', '/index.html'].includes(pathname) && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
      if (req.headers['sec-fetch-site'] === 'cross-site' && !openingHome) throw fail(403, 'CROSS_SITE_REJECTED', '不接受其他网站访问本地资料。');
      const cookie = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('mxz_session='))?.slice(12);
      let session = sessions.get(cookie);
      if (session && Date.now() - session.createdAt > 24 * 60 * 60 * 1000) { sessions.delete(cookie); session = undefined; }
      if (pathname === '/api/bootstrap' && req.method === 'GET') {
        const headers = {};
        if (!session) {
          const token = randomBytes(32).toString('hex');
          session = { csrfToken: randomBytes(32).toString('hex'), createdAt: Date.now() };
          if (sessions.size > 1000) sessions.clear();
          sessions.set(token, session);
          headers['Set-Cookie'] = `mxz_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`;
        }
        return json(res, 200, { version: '2.0.0-local', csrfToken: session.csrfToken, projects: store.projects(), operator: { id: 'local-owner', name: '本机使用者', role: 'local_owner' }, capabilities: capabilities() }, headers);
      }
      if (pathname === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true, version: '2.0.0-local', localOnly: true });
      if (pathname.startsWith('/api/')) {
        if (!session) throw fail(401, 'SESSION_REQUIRED', '请刷新页面以连接本地工作空间。');
        if (!['GET', 'HEAD'].includes(req.method) && !same(req.headers['x-mxz-csrf'], session.csrfToken)) throw fail(403, 'CSRF_REJECTED', '操作凭据已失效，请刷新页面后重试。');
        if (pathname === '/api/system' && req.method === 'GET') return json(res, 200, { version: '2.0.0-local', capabilities: capabilities(), storage: { mode: 'SQLite + 本机原件目录', location: '.local-data', persistent: true }, notice: '仅本机访问，未启用云同步或多用户授权。' });
        if (pathname === '/api/library' && req.method === 'GET') {
          const library = readSourceLibrary();
          return json(res, 200, library);
        }
        if (pathname === '/api/projects' && req.method === 'POST') return json(res, 201, { project: store.createProject(await jsonBody(req)) });
        if (pathname === '/api/examples' && req.method === 'POST') {
          if (activeUploads) throw fail(429, 'BUSY', '文件正在处理，请稍后创建体验企业。');
          activeUploads++;
          try { return json(res, 201, await example()); } finally { activeUploads--; }
        }
        const facilityMatch = pathname.match(new RegExp(`^/api/projects/(${idPattern})/facility(?:/(extract))?$`));
        if (facilityMatch) {
          const [, projectId, action] = facilityMatch;
          store.project(projectId);
          if (!action && req.method === 'GET') return json(res, 200, { facility: snapshot(projectId).facility });
          if (action === 'extract' && req.method === 'POST') return json(res, 200, store.extractFacility(projectId, await jsonBody(req)));
          if (!action && req.method === 'PUT') {
            store.saveFacility(projectId, await jsonBody(req));
            const updated = snapshot(projectId);
            return json(res, 200, { facility: updated.facility, snapshot: updated });
          }
          throw fail(405, 'METHOD_NOT_ALLOWED', '此建设登记接口不支持该操作。');
        }
        const match = pathname.match(new RegExp(`^/api/projects/(${idPattern})(?:/(documents|cases|export)(?:/(${idPattern})(?:/(original|analyze|reparse|evaluate))?)?)?$`));
        if (!match) throw fail(404, 'NOT_FOUND', '此功能接口不存在。');
        const [, projectId, collection, itemId, action] = match;
        store.project(projectId);
        if (!collection && req.method === 'GET') return json(res, 200, snapshot(projectId));
        if (collection === 'export' && !itemId && req.method === 'GET') return json(res, 200, store.export(projectId, capabilities()), { 'Content-Disposition': `attachment; filename="mxz-${projectId}.json"` });
        if (collection === 'documents') {
          if (!itemId && req.method === 'POST') {
            if (activeUploads >= 2) throw fail(429, 'BUSY', '正在处理其他文件，请稍后再试。');
            activeUploads++;
            try {
              if (!req.headers['content-type']?.startsWith('multipart/form-data;')) throw fail(415, 'MULTIPART_REQUIRED', '请以文件上传方式提交资料。');
              const buffer = await readBody(req, maxUploadBytes + 100000);
              let form;
              try { form = await new Request(origin, { method: 'POST', headers: { 'Content-Type': req.headers['content-type'] }, body: buffer }).formData(); }
              catch { throw fail(400, 'INVALID_UPLOAD', '无法读取文件上传内容。'); }
              const file = form.get('file');
              if (!(file instanceof File) || form.getAll('file').length !== 1) throw fail(422, 'FILE_REQUIRED', '每次请求请选择一份文件。');
              const result = await receiveDocument(projectId, file.name, form.get('kind') || 'other', file.type, Buffer.from(await file.arrayBuffer()));
              return json(res, result.duplicate ? 200 : 201, { ...result, snapshot: snapshot(projectId) });
            } finally { activeUploads--; }
          }
          if (itemId && req.method === 'GET') {
            const document = store.document(projectId, itemId);
            if (!action) return json(res, 200, { document });
            if (action === 'original') {
              const original = await readFile(store.blobPath(projectId, itemId));
              res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="document"; filename*=UTF-8''${encodeURIComponent(document.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
              return res.end(original);
            }
          }
          if (itemId && action === 'analyze' && req.method === 'POST') {
            const document = store.document(projectId, itemId);
            const analysis = await analyzeDocument(document, { env });
            const updated = store.updateDocument(projectId, itemId, { analysis }, 'document.model_candidates');
            return json(res, 200, { document: updated, snapshot: snapshot(projectId) });
          }
          if (itemId && action === 'reparse' && req.method === 'POST') {
            const document = store.document(projectId, itemId);
            if (activeUploads >= 2) throw fail(429, 'BUSY', '正在处理其他文件，请稍后重试。');
            activeUploads++;
            try {
              const parsed = await parseDocument(store.blobPath(projectId, itemId), document.name);
              const updated = store.updateDocument(projectId, itemId, { ...parsed, analysis: null }, 'document.reparsed');
              return json(res, 200, { document: updated, snapshot: snapshot(projectId) });
            } finally { activeUploads--; }
          }
        }
        if (collection === 'cases') {
          if (!itemId && req.method === 'POST') { store.createCase(projectId, (await jsonBody(req)).title); return json(res, 201, snapshot(projectId)); }
          if (itemId && !action && req.method === 'PUT') { store.updateCase(projectId, itemId, await jsonBody(req)); return json(res, 200, snapshot(projectId)); }
          if (itemId && action === 'evaluate' && req.method === 'POST') { store.transaction(() => store.evaluate(projectId, itemId)); return json(res, 200, snapshot(projectId)); }
        }
        throw fail(405, 'METHOD_NOT_ALLOWED', '此接口不支持该操作。');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(405, 'METHOD_NOT_ALLOWED', '此页面不支持该操作。');
      let decoded;
      try { decoded = decodeURIComponent(pathname); } catch { throw fail(400, 'INVALID_PATH', '路径无效。'); }
      if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some(part => part === '..' || part.startsWith('.'))) throw fail(404, 'NOT_FOUND', '页面不存在。');
      const relative = decoded === '/' ? 'index.html' : decoded.slice(1);
      if (relative !== 'index.html' && !relative.startsWith('assets/')) throw fail(404, 'NOT_FOUND', '页面不存在。');
      const ext = path.extname(relative);
      if (!contentTypes[ext]) throw fail(404, 'NOT_FOUND', '页面不存在。');
      let file;
      try { file = await readFile(path.join(directory, 'dist', relative)); } catch { throw fail(404, 'NOT_FOUND', '页面不存在。'); }
      res.writeHead(200, { 'Content-Type': contentTypes[ext], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
      res.end(req.method === 'HEAD' ? undefined : file);
    } catch (error) {
      if (res.headersSent) return res.end();
      const known = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599;
      if (!known) process.stderr.write(`本地服务错误：${error.code || error.name || 'UNKNOWN'}\n`);
      json(res, known ? error.status : 500, { error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : '本地处理未完成，请稍后重试；已有资料保留。' } });
    }
  });
  server.requestTimeout = 70000;
  server.headersTimeout = 10000;
  return {
    server, store, capabilities, receiveDocument,
    async listen(port = Number(env.MXZ_PORT || 4180)) { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); }); return `http://127.0.0.1:${server.address().port}`; },
    async close() { if (server.listening) await new Promise(resolve => server.close(resolve)); store.close(); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  try {
    const address = await app.listen();
    console.log(`蒙小智本地工作台已启动：${address}\n原件与数据库保存在 ${app.store.directory}\n仅本机访问；按 Ctrl+C 停止服务。`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close().then(() => process.exit(0)));
  } catch (error) {
    if (error.code === 'EADDRINUSE') console.error('端口4180已占用。如蒙小智已在运行，请直接打开 http://127.0.0.1:4180；也可设置MXZ_PORT使用其他端口。');
    else console.error('本地服务未能启动，请核对Node版本与数据目录权限。');
    await app.close(); process.exitCode = 1;
  }
}
