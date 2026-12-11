import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createApp } from '../server/main.mjs';

// Every test uses synthetic records in a fresh OS temporary directory. No real local data is opened.
async function setup(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxz-api-test-'));
  let app = await createApp({ dataDir, env: {} });
  let base = await app.listen(0);
  let cookie = '', csrf = '';
  const login = async () => {
    const response = await fetch(`${base}/api/bootstrap`);
    assert.equal(response.status, 200);
    cookie = response.headers.get('set-cookie').split(';')[0];
    const body = await response.json(); csrf = body.csrfToken;
    return { response, body };
  };
  await login();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const request = async (pathname, { method = 'GET', body, headers = {}, authenticated = true, token = true } = {}) => {
    const h = { ...(authenticated ? { Cookie: cookie } : {}), ...(method !== 'GET' && token ? { 'X-MXZ-CSRF': csrf } : {}), ...headers };
    if (body !== undefined && !(body instanceof FormData)) { h['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    const response = await fetch(`${base}${pathname}`, { method, headers: h, body });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { response, data };
  };
  const project = async (name = '集成测试虚构企业') => {
    const result = await request('/api/projects', { method: 'POST', body: { name, site: '虚构测试一车间', industry: '危险化学品', city: '鄂尔多斯市' } });
    assert.equal(result.response.status, 201, JSON.stringify(result.data));
    return result.data.project;
  };
  const upload = async (projectId, name, content, kind = 'other') => {
    const form = new FormData();
    form.append('file', new Blob([content], { type: 'text/plain' }), name);
    form.append('kind', kind);
    const result = await request(`/api/projects/${projectId}/documents`, { method: 'POST', body: form });
    assert.ok([200, 201].includes(result.response.status), JSON.stringify(result.data));
    return result;
  };
  const createCase = async (projectId, title = '测试规程变更') => {
    const result = await request(`/api/projects/${projectId}/cases`, { method: 'POST', body: { title } });
    assert.equal(result.response.status, 201, JSON.stringify(result.data));
    return result.data.cases.find(item => item.title === title);
  };
  return {
    request, project, upload, createCase, dataDir,
    get base() { return base; }, get cookie() { return cookie; }, get csrf() { return csrf; },
    async restart() { const oldCookie = cookie; await app.close(); app = await createApp({ dataDir, env: {} }); base = await app.listen(0); await login(); return oldCookie; },
  };
}

test('bootstrap creates a local HttpOnly session and exposes honest capabilities', async t => {
  const api = await setup(t);
  const response = await fetch(`${api.base}/api/bootstrap`);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.match(response.headers.get('set-cookie'), /SameSite=Strict/);
  const data = await response.json();
  assert.match(data.csrfToken, /^[a-f0-9]{64}$/);
  assert.equal(data.capabilities.localOnly, true);
  assert.equal(data.capabilities.singleOperator, true);
  assert.equal(data.capabilities.modelConfigured, false);
  assert.equal(data.capabilities.governmentReporting, false);
  assert.equal(data.capabilities.monthlyLegalUpdates, false);
});

test('requests without session or correct CSRF are rejected without creating records', async t => {
  const api = await setup(t);
  const input = { name: '未授权虚构企业', site: '测试', industry: '矿山', city: '包头市' };
  let result = await api.request('/api/projects', { method: 'POST', body: input, authenticated: false });
  assert.equal(result.response.status, 401);
  assert.equal(result.data.error.code, 'SESSION_REQUIRED');
  result = await api.request('/api/projects', { method: 'POST', body: input, token: false });
  assert.equal(result.response.status, 403);
  assert.equal(result.data.error.code, 'CSRF_REJECTED');
  result = await api.request('/api/projects', { method: 'POST', body: input, headers: { 'X-MXZ-CSRF': '0'.repeat(64) } });
  assert.equal(result.response.status, 403);
  const listing = await api.request('/api/bootstrap');
  assert.equal(listing.data.projects.length, 0);
});

test('malformed non-ASCII CSRF is rejected as authorization failure rather than an internal error', async t => {
  const api = await setup(t);
  const result = await api.request('/api/projects', { method: 'POST', body: { name: '虚构', site: '场所', industry: '矿山', city: '包头市' }, headers: { 'X-MXZ-CSRF': 'é'.repeat(64) } });
  assert.equal(result.response.status, 403);
  assert.equal(result.data.error.code, 'CSRF_REJECTED');
});

test('cross-origin, cross-site and unexpected Host are rejected even with valid session', async t => {
  const api = await setup(t);
  let result = await api.request('/api/system', { headers: { Origin: 'https://external.invalid' } });
  assert.equal(result.response.status, 403);
  assert.equal(result.data.error.code, 'ORIGIN_REJECTED');
  result = await api.request('/api/system', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(result.response.status, 403);
  assert.equal(result.data.error.code, 'CROSS_SITE_REJECTED');
  const hostResponse = await new Promise((resolve, reject) => {
    const req = http.get(`${api.base}/api/bootstrap`, { headers: { Host: 'external.invalid', Cookie: api.cookie } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    }); req.on('error', reject);
  });
  assert.equal(hostResponse.status, 403);
  assert.equal(hostResponse.body.error.code, 'HOST_REJECTED');
  result = await api.request('/api/system', { headers: { Origin: api.base } });
  assert.equal(result.response.status, 200);
});

test('project creation persists normalized fields and rejects unsupported industries', async t => {
  const api = await setup(t);
  const project = await api.project('  测试企业  ');
  assert.equal(project.name, '测试企业');
  const result = await api.request(`/api/projects/${project.id}`);
  assert.equal(result.response.status, 200);
  assert.equal(result.data.project.id, project.id);
  assert.deepEqual(result.data.documents, []);
  assert.deepEqual(result.data.cases, []);
  const invalid = await api.request('/api/projects', { method: 'POST', body: { name: '测试', site: '场所', industry: '虚构行业', city: '包头市' } });
  assert.equal(invalid.response.status, 422);
  assert.equal(invalid.data.error.code, 'INVALID_INDUSTRY');
});

test('original bytes are preserved privately and same-name same-size different content is not deduplicated', async t => {
  const api = await setup(t), project = await api.project();
  const originalA = Buffer.from('AAA\n真实测试资料\n'), originalB = Buffer.from('BBB\n真实测试资料\n');
  assert.equal(originalA.length, originalB.length);
  const a = await api.upload(project.id, '相同文件名.txt', originalA);
  const b = await api.upload(project.id, '相同文件名.txt', originalB);
  assert.equal(a.response.status, 201); assert.equal(b.response.status, 201);
  assert.equal(a.data.duplicate, false); assert.equal(b.data.duplicate, false);
  assert.notEqual(a.data.document.id, b.data.document.id);
  assert.notEqual(a.data.document.sha256, b.data.document.sha256);
  assert.equal(a.data.document.sha256, createHash('sha256').update(originalA).digest('hex'));
  assert.equal(a.data.document.status, 'parsed');
  assert.ok(a.data.document.segments.some(segment => segment.text === '真实测试资料'));
  const download = await api.request(`/api/projects/${project.id}/documents/${a.data.document.id}/original`);
  assert.equal(download.response.status, 200);
  assert.deepEqual(download.data, originalA);
  assert.match(download.response.headers.get('content-disposition'), /^attachment/);
  assert.equal(download.response.headers.get('x-content-type-options'), 'nosniff');
  const files = await readdir(path.join(api.dataDir, 'originals'));
  assert.equal(files.length, 2);
  for (const file of files) assert.equal((await stat(path.join(api.dataDir, 'originals', file))).mode & 0o077, 0);
  assert.equal((await stat(path.join(api.dataDir, 'workspace.sqlite'))).mode & 0o077, 0);
});

test('same content deduplicates within one project, not across projects', async t => {
  const api = await setup(t), aProject = await api.project('企业A'), bProject = await api.project('企业B');
  const content = '合成同内容资料\n';
  const first = await api.upload(aProject.id, '原件.txt', content, 'policy');
  const duplicate = await api.upload(aProject.id, '改名.txt', content, 'other');
  assert.equal(duplicate.response.status, 200);
  assert.equal(duplicate.data.duplicate, true);
  assert.equal(duplicate.data.document.id, first.data.document.id);
  assert.equal(duplicate.data.snapshot.documents.length, 1);
  const foreign = await api.upload(bProject.id, '原件.txt', content, 'policy');
  assert.equal(foreign.response.status, 201);
  assert.equal(foreign.data.duplicate, false);
  assert.notEqual(foreign.data.document.id, first.data.document.id);
});

test('project-scoped document reads and all case evidence references reject foreign originals', async t => {
  const api = await setup(t), a = await api.project('企业A'), b = await api.project('企业B');
  const foreign = (await api.upload(b.id, 'B制度.txt', '仅企业B的合成制度')).data.document;
  const item = await api.createCase(a.id);
  for (const suffix of ['', '/original']) {
    const result = await api.request(`/api/projects/${a.id}/documents/${foreign.id}${suffix}`);
    assert.equal(result.response.status, 404);
  }
  for (const edit of [
    data => { data.policyDocumentId = foreign.id; },
    data => { data.procedureDocumentId = foreign.id; },
    data => { data.rosterDocumentId = foreign.id; },
    data => { data.coverage.sourceDocumentIds = [foreign.id]; },
    data => { data.training = [{ id: 'TR1', personId: 'P1', version: 'V3', date: '2026-01-01', passed: true, documentId: foreign.id, locator: '第1行' }]; },
  ]) {
    const data = structuredClone(item.data); edit(data);
    const result = await api.request(`/api/projects/${a.id}/cases/${item.id}`, { method: 'PUT', body: { expectedRevision: item.revision, data } });
    assert.equal(result.response.status, 422);
    assert.equal(result.data.error.code, 'FOREIGN_DOCUMENT');
  }
  const snapshot = await api.request(`/api/projects/${a.id}`);
  assert.equal(snapshot.data.cases[0].revision, item.revision);
  assert.equal(snapshot.data.documents.length, 0);
  const exported = await api.request(`/api/projects/${a.id}/export`);
  assert.equal(JSON.stringify(exported.data).includes(foreign.id), false);
  const foreignCase = await api.request(`/api/projects/${b.id}/cases/${item.id}`, { method: 'PUT', body: { expectedRevision: item.revision, data: item.data } });
  assert.equal(foreignCase.response.status, 404);
});

test('nonexistent evidence references cannot be saved as valid', async t => {
  const api = await setup(t), project = await api.project(), item = await api.createCase(project.id);
  const result = await api.request(`/api/projects/${project.id}/cases/${item.id}`, { method: 'PUT', body: { expectedRevision: item.revision, data: { ...item.data, policyDocumentId: randomUUID() } } });
  assert.equal(result.response.status, 422);
  assert.equal(result.data.error.code, 'FOREIGN_DOCUMENT');
});

test('optimistic revision rejects stale and simultaneous saves without silently overwriting', async t => {
  const api = await setup(t), project = await api.project(), item = await api.createCase(project.id);
  const target = `/api/projects/${project.id}/cases/${item.id}`;
  const [first, second] = await Promise.all(['first', 'second'].map(notes => api.request(target, { method: 'PUT', body: { expectedRevision: item.revision, data: { ...item.data, notes } } })));
  assert.deepEqual([first.response.status, second.response.status].sort(), [200, 409]);
  const accepted = first.response.status === 200 ? first : second;
  const rejected = first.response.status === 409 ? first : second;
  assert.equal(rejected.data.error.code, 'REVISION_CONFLICT');
  const saved = accepted.data.cases.find(c => c.id === item.id);
  assert.equal(saved.revision, 2);
  const stale = await api.request(target, { method: 'PUT', body: { expectedRevision: 1, data: { ...item.data, notes: 'stale' } } });
  assert.equal(stale.response.status, 409);
  const final = await api.request(`/api/projects/${project.id}`);
  assert.equal(final.data.cases[0].data.notes, saved.data.notes);
  assert.equal(final.data.cases[0].revision, 2);
});

test('real original anchors drive gap-to-complete updates while retaining evaluation history', async t => {
  const api = await setup(t), project = await api.project();
  const entries = [
    ['制度.txt', 'policy', '规程变更后，受影响人员须在启用前完成对应版本培训且考核通过。'],
    ['规程.txt', 'procedure', '编号SOP-TEST，V3，2026-01-10启用。'],
    ['人员.txt', 'roster', 'P001 张甲\nP002 李乙'],
    ['台账.txt', 'training', '完整测试台账范围2026-01-01至2026-01-15。\nT001 P001 V3 2026-01-09 通过'],
  ];
  const docs = [];
  for (const [name, kind, content] of entries) docs.push((await api.upload(project.id, name, content, kind)).data.document);
  const [policy, procedure, roster, ledger] = docs;
  const item = await api.createCase(project.id);
  assert.equal(item.evaluation.status, 'pending');
  const data = {
    ...item.data, applicability: 'applicable', procedureNumber: 'SOP-TEST', version: 'V3', effectiveDate: '2026-01-10', inUse: true,
    policyDocumentId: policy.id, policyLocator: policy.segments[0].locator,
    procedureDocumentId: procedure.id, procedureLocator: procedure.segments[0].locator,
    rosterDocumentId: roster.id, rosterLocator: roster.segments[0].locator,
    requirementConfirmed: true, beforeUseRequired: true, assessmentRequired: true,
    people: [{ id: 'P001', name: '张甲' }, { id: 'P002', name: '李乙' }],
    training: [{ id: 'T001', personId: 'P001', version: 'V3', date: '2026-01-09', passed: true, documentId: ledger.id, locator: ledger.segments[1].locator }],
    coverage: { status: 'complete', from: '2026-01-01', to: '2026-01-15', sourceDocumentIds: [ledger.id], note: '本测试场所、规程与2名人员在该期间的完整台账，企业已核实。' }, businessStatus: 'closed',
  };
  const target = `/api/projects/${project.id}/cases/${item.id}`;
  let saved = await api.request(target, { method: 'PUT', body: { expectedRevision: 1, data } });
  assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.cases[0].evaluation.status, 'gap');
  const gapId = saved.data.cases[0].evaluation.id;
  const additional = (await api.upload(project.id, '补充培训.txt', 'T002 P002 V3 2026-01-12 通过', 'training')).data.document;
  data.training.push({ id: 'T002', personId: 'P002', version: 'V3', date: '2026-01-12', passed: true, documentId: additional.id, locator: additional.segments[0].locator });
  saved = await api.request(target, { method: 'PUT', body: { expectedRevision: 2, data } });
  assert.equal(saved.response.status, 200);
  const current = saved.data.cases[0];
  assert.equal(current.evaluation.status, 'complete');
  assert.equal(current.evaluation.historicalIssues.length, 1);
  assert.equal(current.data.businessStatus, 'closed');
  assert.ok(saved.data.evaluations.some(evaluation => evaluation.id === gapId && evaluation.status === 'gap'));
  assert.ok(saved.data.evaluations.some(evaluation => evaluation.status === 'pending'));
  const count = saved.data.evaluations.length;
  const repeat = await api.request(`${target}/evaluate`, { method: 'POST' });
  assert.equal(repeat.response.status, 200);
  assert.equal(repeat.data.evaluations.length, count);
  assert.equal(repeat.data.cases[0].evaluation.id, current.evaluation.id);
  assert.deepEqual(repeat.data.summary, { documents: 5, cases: 1, pending: 0, gaps: 0, complete: 1, archiveLinks: repeat.data.summary.archiveLinks, designFindings: 0, materialsPending: 0 });
  assert.ok(repeat.data.summary.archiveLinks > 0);
  const exported = await api.request(`/api/projects/${project.id}/export`);
  assert.equal(exported.data.format, 'MXZ-LOCAL-EXPORT-1');
  const prior = exported.data.evaluationInputs.find(input => input.evaluationId === gapId);
  assert.equal(prior.data.training.length, 1);
  assert.ok(prior.documents.find(doc => doc.id === ledger.id).segments.length > 0);
  assert.ok(exported.data.audit.some(event => event.event === 'case.updated'));
});

test('SQLite and original files survive an application restart while sessions do not', async t => {
  const api = await setup(t), project = await api.project('持久化测试虚构企业');
  const contents = '重启测试原件\n仅测试数据';
  const document = (await api.upload(project.id, '保留.txt', contents, 'policy')).data.document;
  const item = await api.createCase(project.id);
  const before = await api.request(`/api/projects/${project.id}`);
  const oldCookie = await api.restart();
  const oldSession = await fetch(`${api.base}/api/projects/${project.id}`, { headers: { Cookie: oldCookie } });
  assert.equal(oldSession.status, 401);
  const after = await api.request(`/api/projects/${project.id}`);
  assert.equal(after.response.status, 200);
  assert.equal(after.data.project.id, project.id);
  assert.equal(after.data.cases[0].id, item.id);
  assert.equal(after.data.cases[0].revision, item.revision);
  assert.deepEqual(after.data.evaluations, before.data.evaluations);
  const original = await api.request(`/api/projects/${project.id}/documents/${document.id}/original`);
  assert.equal(original.data.toString('utf8'), contents);
  const sqlite = await readFile(path.join(api.dataDir, 'workspace.sqlite'));
  assert.equal(sqlite.subarray(0, 15).toString('ascii'), 'SQLite format 3');
});

test('unsupported and malformed documents retain downloadable originals with honest parse states', async t => {
  const api = await setup(t), project = await api.project();
  const unsupported = await api.upload(project.id, 'sample.xyz', 'Synthetic unsupported data');
  assert.equal(unsupported.data.document.status, 'unsupported');
  const broken = await api.upload(project.id, 'broken.json', '{ malformed json');
  assert.equal(broken.data.document.status, 'parse_failed');
  for (const result of [unsupported, broken]) {
    const original = await api.request(`/api/projects/${project.id}/documents/${result.data.document.id}/original`);
    assert.equal(original.response.status, 200);
    assert.ok(original.data.length > 0);
  }
});

test('private database and originals are not served through static paths', async t => {
  const api = await setup(t);
  for (const pathname of ['/.local-data/workspace.sqlite', '/server/main.mjs', '/assets/%2E%2E%2Fserver/main.mjs', '/assets/..%2F..%2F.local-data/workspace.sqlite']) {
    const result = await api.request(pathname);
    assert.equal(result.response.status, 404, pathname);
  }
});

test('ordinary top-level navigation opens the shell but cross-site API reads stay blocked', async t => {
  const api = await setup(t);
  const fetchHttp = pathname => new Promise((resolve, reject) => {
    http.get(`${api.base}${pathname}`, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } }, response => {
      let body = ''; response.setEncoding('utf8'); response.on('data', c => body += c); response.on('end', () => resolve({ status: response.statusCode, body }));
    }).on('error', reject);
  });
  const page = await fetchHttp('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /local-workspace.js/);
  const apiPage = await fetchHttp('/api/bootstrap');
  assert.equal(apiPage.status, 403);
});

test('re-extraction preserves the document identity and original; unconfigured AI cannot invent candidates', async t => {
  const api = await setup(t), project = await api.project();
  const raw = '重新提取的原件\nV3 培训要求';
  const doc = (await api.upload(project.id, '规程.txt', raw, 'procedure')).data.document;
  const base = `/api/projects/${project.id}/documents/${doc.id}`;
  const reparsed = await api.request(`${base}/reparse`, { method: 'POST' });
  assert.equal(reparsed.response.status, 200);
  assert.equal(reparsed.data.document.id, doc.id);
  assert.equal(reparsed.data.document.sha256, doc.sha256);
  assert.deepEqual(reparsed.data.document.segments, doc.segments);
  assert.equal(reparsed.data.snapshot.documents.length, 1);
  const analysis = await api.request(`${base}/analyze`, { method: 'POST' });
  assert.equal(analysis.response.status, 503);
  assert.equal(analysis.data.error.code, 'AI_UNCONFIGURED');
  const original = await api.request(`${base}/original`);
  assert.equal(original.data.toString('utf8'), raw);
  const exported = await api.request(`/api/projects/${project.id}/export`);
  assert.ok(exported.data.audit.some(item => item.event === 'document.reparsed'));
});

test('design intake flows through snapshot and export without inventing operating work', async t => {
  const api = await setup(t), project = await api.project('专篇联调虚构企业');
  const received = await api.upload(project.id, '一期设计说明.txt', '本次设计范围为一期生产装置，二期不在本次设计范围内。\n本项目拟建罐区，建成后开展验收。\n本项目甲罐区构成危险化学品三级重大危险源。\n本项目甲罐区构成危险化学品二级重大危险源。', 'design');
  const originalId = received.data.document.id;
  let result = await api.request(`/api/projects/${project.id}`);
  const review = result.data.designReview;
  assert.equal(review.status, 'available');
  assert.equal(review.sourceDocumentId, originalId);
  assert.ok(review.findings.some(item => item.id.startsWith('hazard-grade')));
  assert.equal(review.requests.find(item => item.kind === 'policy').status, 'pending');
  assert.equal(result.data.cases.length, 0);
  assert.equal(result.data.facility.operations.length, 0);
  assert.equal(result.data.summary.archiveLinks, 2);
  assert.equal(result.data.summary.gaps, 0);
  await api.upload(project.id, '现行制度样本.txt', '仅为合成集成测试，不代表已审查。', 'policy');
  await api.restart();
  result = await api.request(`/api/projects/${project.id}/export`);
  assert.equal(result.data.designReview.sourceDocumentId, originalId);
  assert.equal(result.data.designReview.requests.find(item => item.kind === 'policy').status, 'provided');
  assert.equal(result.data.designReview.requests.find(item => item.kind === 'permit').status, 'pending');
  assert.equal(result.data.cases.length, 0);
  assert.equal(result.data.facility.operations.length, 0);
  const other = await api.project('其他隔离企业');
  result = await api.request(`/api/projects/${other.id}`);
  assert.equal(result.data.designReview.status, 'empty');
  assert.equal(result.data.summary.archiveLinks, 0);
});

test('document upload automatically produces scoped legal intake and survives restart without sample data', async t => {
  // This integration test checks the registered version within its verification
  // window. Separate legal-review tests cover stale/future verification dates.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-21T00:00:00Z') });
  const api=await setup(t);
  const p=await api.project('引用核验合成企业');
  const other=await api.project('隔离合成企业');
  const upload=await api.upload(p.id,'依据.txt','1、《化工企业工艺安全管理实施导则》AQ/T3034-2010\n2、《未知合成规定》（2026年）','design');
  assert.equal(upload.data.snapshot.legalReview.total,2);
  assert.equal(upload.data.snapshot.legalReview.references.find(r=>r.family==='AQ/T3034').status,'updated');
  assert.equal(upload.data.snapshot.legalReview.references.find(r=>r.title==='未知合成规定').status,'unverified');
  assert.equal(upload.data.snapshot.intake.modules.graph,true);
  assert.equal(upload.data.snapshot.intake.modules.scene,false);
  assert.equal(upload.data.snapshot.intake.modules.reporting,false);
  assert.equal(upload.data.snapshot.cases.length,0);
  assert.equal(upload.data.snapshot.facility.operations.length,0);
  assert.equal((await api.request(`/api/projects/${other.id}`)).data.legalReview.total,0);
  const digest=upload.data.snapshot.legalReview.inputDigest;
  await api.restart();
  const next=await api.request(`/api/projects/${p.id}`);
  assert.equal(next.data.legalReview.inputDigest,digest);
  assert.equal(next.data.documents.length,1);
  assert.equal((await api.request(`/api/projects/${p.id}/export`)).data.legalReview.total,2);
});
