import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/main.mjs';

async function setup(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxz-facility-test-'));
  let app = await createApp({ dataDir, env: {} }), base = await app.listen(0), cookie, csrf;
  async function bootstrap() { const response = await fetch(`${base}/api/bootstrap`); cookie = response.headers.get('set-cookie').split(';')[0]; csrf = (await response.json()).csrfToken; }
  await bootstrap();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  async function req(url, method = 'GET', body, headers = {}) {
    const h = { Cookie: cookie, ...(method !== 'GET' ? { 'X-MXZ-CSRF': csrf } : {}), ...headers };
    if (body !== undefined && !(body instanceof FormData)) { h['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    const response = await fetch(`${base}${url}`, { method, headers: h, body });
    return { status: response.status, data: await response.json() };
  }
  async function project(name = '虚构建设登记测试企业') { const result = await req('/api/projects', 'POST', { name, site: '测试一车间', industry: '危险化学品', city: '鄂尔多斯市' }); assert.equal(result.status, 201); return result.data.project; }
  async function upload(projectId, content = '本项目新建甲醇生产车间；配套建设消防泵房和办公楼。', name = '安全设计专篇.txt', kind = 'design') {
    const form = new FormData(); form.append('kind', kind); form.append('file', new Blob([content], { type: 'text/plain' }), name);
    const result = await req(`/api/projects/${projectId}/documents`, 'POST', form); assert.equal(result.status, 201, JSON.stringify(result.data)); return result.data.document;
  }
  return { req, project, upload, get base() { return base; }, get cookie() { return cookie; }, async restart() { await app.close(); app = await createApp({ dataDir, env: {} }); base = await app.listen(0); await bootstrap(); } };
}

test('initial facility appears in the project snapshot with no fake site indicators', async t => {
  const api = await setup(t), project = await api.project();
  const response = await api.req(`/api/projects/${project.id}/facility`);
  assert.equal(response.status, 200); assert.equal(response.data.facility.projectId, project.id);
  assert.equal(response.data.facility.revision, 0); assert.equal(response.data.facility.updatedAt, null);
  assert.deepEqual(response.data.facility.units, []); assert.equal(response.data.facility.physicalState, 'not_connected');
  const snapshot = await api.req(`/api/projects/${project.id}`);
  assert.deepEqual(snapshot.data.facility, response.data.facility);
  assert.equal(Object.hasOwn(response.data.facility, 'riskScore'), false);
});

test('design upload and extraction return traceable candidates without persistence', async t => {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  assert.equal(document.kind, 'design'); assert.equal(document.status, 'parsed');
  const result = await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 });
  assert.equal(result.status, 200); assert.equal(result.data.sourceVersion, document.sha256); assert.equal(result.data.baseRevision, 0);
  assert.equal(result.data.candidates.length, 3); assert.ok(result.data.candidates.every(unit => unit.confirmed === false && unit.documentId === document.id));
  const unchanged = await api.req(base); assert.equal(unchanged.data.facility.revision, 0); assert.deepEqual(unchanged.data.facility.units, []);
  assert.deepEqual((await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 })).data.candidates, result.data.candidates);
});

test('confirmed units save with source hash, project work references and readonly derived state', async t => {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  const created = await api.req(`/api/projects/${project.id}/cases`, 'POST', { title: '关联测试工作' }), item = created.data.cases[0];
  const extraction = await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 });
  const unit = { ...extraction.data.candidates[0], confirmed: true, caseIds: [item.id], notes: '人工核实的测试内容', derived: { status: 'safe' } };
  const result = await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units: [unit] });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const facility = result.data.facility;
  assert.equal(facility.revision, 1); assert.equal(facility.sourceVersion, document.sha256);
  assert.equal(facility.units[0].derived.status, 'pending'); assert.equal(facility.units[0].derived.caseCount, 1);
  assert.equal(facility.units[0].derived.physicalState, 'not_connected'); assert.ok(facility.updatedAt);
  assert.deepEqual(result.data.snapshot.facility, facility);
  const exported = await api.req(`/api/projects/${project.id}/export`);
  assert.deepEqual(exported.data.facility, facility); assert.ok(exported.data.audit.some(event => event.event === 'facility.updated'));
});

test('cross-project originals, case references and invented evidence locators cannot enter registration', async t => {
  const api = await setup(t), a = await api.project('企业A'), b = await api.project('企业B');
  const own = await api.upload(a.id), foreign = await api.upload(b.id);
  const otherCase = (await api.req(`/api/projects/${b.id}/cases`, 'POST', { title: '企业B工作' })).data.cases[0];
  const base = `/api/projects/${a.id}/facility`, candidate = (await api.req(`${base}/extract`, 'POST', { documentId: own.id, expectedRevision: 0 })).data.candidates[0];
  assert.equal((await api.req(`${base}/extract`, 'POST', { documentId: foreign.id, expectedRevision: 0 })).status, 404);
  for (const mutate of [
    value => { value.sourceDocumentId = foreign.id; }, value => { value.units[0].documentId = foreign.id; },
    value => { value.units[0].caseIds = [otherCase.id]; }, value => { value.units[0].locator = '第999行'; },
    value => { value.units[0].capacity = '伪造规模100万吨'; },
  ]) {
    const value = { expectedRevision: 0, sourceDocumentId: own.id, units: [{ ...candidate, confirmed: true }] }; mutate(value);
    assert.equal((await api.req(base, 'PUT', value)).status, 422);
  }
  assert.equal((await api.req(base)).data.facility.revision, 0);
  const exported = await api.req(`/api/projects/${a.id}/export`);
  assert.equal(JSON.stringify(exported.data.facility).includes(foreign.id), false);
  assert.equal(JSON.stringify(exported.data.facility).includes(otherCase.id), false);
});

test('concurrent and stale registration writes return 409 instead of losing accepted changes', async t => {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  const candidate = (await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 })).data.candidates[0];
  const responses = await Promise.all(['first', 'second'].map(notes => api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units: [{ ...candidate, confirmed: true, notes }] })));
  assert.deepEqual(responses.map(result => result.status).sort(), [200, 409]);
  const saved = responses.find(result => result.status === 200).data.facility;
  const stale = await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units: [] });
  assert.equal(stale.status, 409); assert.equal(stale.data.error.code, 'FACILITY_REVISION_CONFLICT');
  const staleExtract = await api.req(`${base}/extract`, 'POST', { expectedRevision: 0, documentId: document.id });
  assert.equal(staleExtract.status, 409);
  assert.deepEqual((await api.req(base)).data.facility, saved);
});

test('extracting again never overwrites already confirmed units, notes or positions', async t => {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  const first = (await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 })).data;
  const confirmed = { ...first.candidates[0], confirmed: true, notes: '确认后保留', x: 41, y: 62 };
  const saved = (await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units: [confirmed] })).data.facility;
  const repeat = await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 1 });
  assert.equal(repeat.status, 200); assert.ok(repeat.data.alreadyRegisteredIds.includes(confirmed.id));
  assert.equal(repeat.data.candidates.some(unit => unit.id === confirmed.id), false);
  assert.deepEqual((await api.req(base)).data.facility, saved);
});

test('changing a linked real work evaluation updates the derived view without changing saved facility revision', async t => {
  const api = await setup(t), project = await api.project(), design = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  const policy = await api.upload(project.id, '合成测试制度：仅文号更正且不改变操作方法时，本次培训关联检查不适用。', '测试制度.txt', 'policy');
  const item = (await api.req(`/api/projects/${project.id}/cases`, 'POST', { title: '规程文号更正' })).data.cases[0];
  const candidate = (await api.req(`${base}/extract`, 'POST', { documentId: design.id, expectedRevision: 0 })).data.candidates[0];
  await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: design.id, units: [{ ...candidate, confirmed: true, caseIds: [item.id] }] });
  const before = (await api.req(base)).data.facility;
  assert.equal(before.units[0].derived.status, 'pending');
  const updated = await api.req(`/api/projects/${project.id}/cases/${item.id}`, 'PUT', { expectedRevision: item.revision, data: { ...item.data, applicability: 'not_applicable', applicabilityNote: '只更正文号，不改变操作方法；按本测试制度确认。', requirementConfirmed: true, policyDocumentId: policy.id, policyLocator: policy.segments[0].locator } });
  assert.equal(updated.status, 200); assert.equal(updated.data.cases[0].evaluation.status, 'not_applicable');
  const after = (await api.req(base)).data.facility;
  assert.equal(after.revision, before.revision); assert.equal(after.updatedAt, before.updatedAt);
  assert.equal(after.units[0].derived.status, 'not_applicable');
  assert.equal(after.units[0].derived.lastEvaluatedAt, updated.data.cases[0].evaluation.evaluatedAt);
});

test('registration survives SQLite restart and does not imply a live interface', async t => {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id), base = `/api/projects/${project.id}/facility`;
  const candidates = (await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 })).data.candidates;
  const saved = (await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units: candidates })).data.facility;
  await api.restart();
  const restored = await api.req(base); assert.deepEqual(restored.data.facility, saved);
  assert.equal(restored.data.facility.units[0].derived.status, 'candidate');
  assert.equal(restored.data.facility.physicalState, 'not_connected');
});

test('facility routes reuse session, CSRF and origin protections', async t => {
  const api = await setup(t), project = await api.project(), base = `/api/projects/${project.id}/facility`;
  const anonymous = await fetch(`${api.base}${base}`); assert.equal(anonymous.status, 401);
  const noCsrf = await fetch(`${api.base}${base}`, { method: 'PUT', headers: { Cookie: api.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: 0, sourceDocumentId: '', units: [] }) });
  assert.equal(noCsrf.status, 403);
  const cross = await api.req(base, 'PUT', { expectedRevision: 0, sourceDocumentId: '', units: [] }, { Origin: 'https://external.invalid' });
  assert.equal(cross.status, 403); assert.equal((await api.req(base)).data.facility.revision, 0);
});

async function operationFixture(t) {
  const api = await setup(t), project = await api.project(), document = await api.upload(project.id, '本项目建设原料罐区；配套新建辅助仓库。', '环境影响评价.txt', 'environment');
  const permit = await api.upload(project.id, '作业票 TEST-001，承包商甲在原料罐区检修，登记4人。', '承包商作业票.txt', 'permit');
  const base = `/api/projects/${project.id}/facility`, candidates = (await api.req(`${base}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 })).data.candidates;
  const operation = { id: 'operation-a', unitId: candidates[0].id, workName: '检修测试', contractor: '测试承包商甲', permitNo: 'TEST-001', permitType: '动火', peopleCount: 4, status: 'active', startAt: new Date(Date.now() - 3600000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(), sourceDocumentId: permit.id, sourceLocator: permit.segments[0].locator, notes: '' };
  const input = { expectedRevision: 0, sourceDocumentId: document.id, units: candidates.map(unit => ({ ...unit, confirmed: true })), operations: [operation] };
  return { api, project, document, permit, base, operation, input };
}

test('environment originals and permit records support a persisted project-scoped operation with derived registration counts', async t => {
  const f = await operationFixture(t);
  assert.equal(f.document.kind, 'environment'); assert.equal(f.permit.kind, 'permit');
  assert.deepEqual(f.input.units.map(unit => unit.name), ['原料罐区', '辅助仓库']);
  f.operation.recordedAt = '2099-01-01'; f.operation.updatedAt = '2099-01-01'; f.operation.derived = { recordedWorkPeople: 999 };
  const response = await f.api.req(f.base, 'PUT', f.input);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  const saved = response.data.facility;
  assert.equal(saved.revision, 1); assert.equal(saved.operations.length, 1);
  assert.notEqual(saved.operations[0].recordedAt, '2099-01-01'); assert.equal(saved.operations[0].sourceVersion, f.permit.sha256);
  assert.equal(saved.operations[0].derived.evidenceStatus, 'available');
  assert.equal(saved.activity.recordedWorkPeople, 4); assert.equal(saved.units[0].activity.recordedWorkPeople, 4); assert.equal(saved.units[1].activity.recordedWorkPeople, 0);
  assert.equal(saved.activity.contractorOperations, 1); assert.equal(saved.units[0].derived.status, 'unlinked');
  const exported = (await f.api.req(`/api/projects/${f.project.id}/export`)).data;
  assert.deepEqual(exported.facility, saved);
  assert.ok(exported.audit.some(item => item.event === 'facility.updated' && item.data.operationIds.includes(f.operation.id)));
  await f.api.restart();
  assert.deepEqual((await f.api.req(f.base)).data.facility, saved);
});

test('older clients omitting operations preserve records while explicit clearing and unit deletion are deliberate', async t => {
  const f = await operationFixture(t), saved = (await f.api.req(f.base, 'PUT', f.input)).data.facility;
  const previousClient = { expectedRevision: saved.revision, sourceDocumentId: saved.sourceDocumentId, units: saved.units.map(unit => ({ ...unit, notes: '仅更新建设备注' })) };
  const update = await f.api.req(f.base, 'PUT', previousClient);
  assert.equal(update.status, 200); assert.deepEqual(update.data.facility.operations, saved.operations);
  const noUnit = await f.api.req(f.base, 'PUT', { ...previousClient, expectedRevision: 2, units: [] });
  assert.equal(noUnit.status, 422); assert.equal(noUnit.data.error.code, 'FACILITY_OPERATION_UNIT_IN_USE');
  const cleared = await f.api.req(f.base, 'PUT', { ...previousClient, expectedRevision: 2, units: [], operations: [] });
  assert.equal(cleared.status, 200); assert.deepEqual(cleared.data.facility.operations, []); assert.equal(cleared.data.facility.activity.recordedWorkPeople, 0);
});

test('operation references and duplicate simultaneous ticket records fail without changing saved revision', async t => {
  const f = await operationFixture(t), foreign = await f.api.project('外项目测试'), foreignDoc = await f.api.upload(foreign.id, '外项目作业票内容', '外项目票证.txt', 'permit');
  for (const change of [
    input => { input.operations[0].sourceDocumentId = foreignDoc.id; input.operations[0].sourceLocator = foreignDoc.segments[0].locator; },
    input => { input.operations[0].sourceLocator = '第999行'; },
    input => { input.operations[0].unitId = 'another-project-unit'; },
    input => { input.operations[0].peopleCount = 1.1; },
    input => { input.operations.push({ ...input.operations[0], id: 'operation-b', unitId: input.units[1].id }); },
  ]) {
    const input = structuredClone(f.input); change(input);
    const response = await f.api.req(f.base, 'PUT', input); assert.equal(response.status, 422, JSON.stringify(response.data));
  }
  assert.equal((await f.api.req(f.base)).data.facility.revision, 0);
  assert.equal(JSON.stringify((await f.api.req(f.base)).data).includes(foreignDoc.id), false);
});

test('operation writes share facility revision concurrency protection and cannot overwrite a newer accepted record', async t => {
  const f = await operationFixture(t);
  const results = await Promise.all([3, 7].map(peopleCount => f.api.req(f.base, 'PUT', { ...f.input, operations: [{ ...f.operation, peopleCount }] })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const saved = results.find(result => result.status === 200).data.facility;
  const stale = await f.api.req(f.base, 'PUT', { ...f.input, operations: [] });
  assert.equal(stale.status, 409); assert.deepEqual((await f.api.req(f.base)).data.facility.operations, saved.operations);
});

test('expired active and missing ticket registrations prompt review while manual source and empty contractor stay valid', async t => {
  const f = await operationFixture(t);
  Object.assign(f.operation, { sourceDocumentId: '', sourceLocator: '', contractor: '', permitNo: '', startAt: '2020-01-01T08:00:00+08:00', endAt: '2020-01-01T09:00:00+08:00' });
  const response = await f.api.req(f.base, 'PUT', f.input);
  assert.equal(response.status, 200);
  const facility = response.data.facility, operation = facility.operations[0];
  assert.equal(operation.derived.status, 'needs_verification'); assert.equal(operation.derived.timeStatus, 'expired');
  assert.equal(operation.derived.evidenceStatus, 'manual'); assert.equal(operation.derived.permitStatus, 'pending');
  assert.equal(facility.activity.recordedWorkPeople, 0); assert.equal(facility.activity.needsVerificationOperations, 1);
  assert.equal(facility.activity.permitPendingOperations, 1); assert.equal(facility.activity.ownOperations, 1);
});
