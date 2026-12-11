import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyFacility, extractFacilityCandidates, validateFacilityInput, deriveFacility } from '../server/facility.mjs';

const now = '2026-10-19T04:00:00.000Z';
function fixture() {
  const projectId = 'project-a';
  const document = { id: 'design-a', projectId, sha256: 'design-hash', status: 'parsed', segments: [{ locator: '第1行', text: '新建原料罐区；配套建设辅助仓库。' }] };
  const permit = { id: 'permit-a', projectId, sha256: 'permit-hash', status: 'parsed', segments: [{ locator: '第1行', text: '作业票 P-001；承包商甲在原料罐区检修，登记3人。' }] };
  const units = extractFacilityCandidates(document).candidates.map(unit => ({ ...unit, confirmed: true }));
  const operation = { id: 'op-a', unitId: units[0].id, contractor: '测试承包商甲', workName: '设备检修', permitNo: 'P-001', permitType: '动火', peopleCount: 3, startAt: '2026-10-19T08:00:00+08:00', endAt: '2026-10-19T16:00:00+08:00', status: 'active', sourceDocumentId: permit.id, sourceLocator: '第1行', notes: '' };
  return { projectId, document, permit, documents: [document, permit], cases: [], now, operation, input: { sourceDocumentId: document.id, units, operations: [operation] } };
}
const save = f => ({ ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) });
const view = (state, f) => deriveFacility(state, f.cases, f.documents, { now: f.now });

test('operation evidence and timestamps are server-owned while manual registrations remain explicitly manual', () => {
  const f = fixture(); Object.assign(f.operation, { recordedAt: '2099-01-01', updatedAt: '2099-01-01', sourceVersion: 'invented', sourceExcerpt: 'invented', derived: { isCurrent: false } });
  const saved = save(f), operation = saved.operations[0];
  assert.equal(operation.recordedAt, now); assert.equal(operation.updatedAt, now);
  assert.equal(operation.sourceVersion, f.permit.sha256); assert.equal(operation.sourceExcerpt, f.permit.segments[0].text);
  assert.equal(operation.startAt, '2026-10-19T00:00:00.000Z'); assert.equal(Object.hasOwn(operation, 'derived'), false);
  f.operation.sourceDocumentId = ''; f.operation.sourceLocator = ''; f.operation.contractor = ''; f.operation.permitNo = '';
  const manual = view(save(f), f);
  assert.equal(manual.operations[0].derived.evidenceStatus, 'manual');
  assert.equal(manual.operations[0].derived.permitStatus, 'pending');
  assert.equal(manual.activity.ownOperations, 1); assert.equal(manual.activity.permitPendingOperations, 1);
  assert.equal(manual.activity.recordedWorkPeople, 3);
});

test('current registration counts require active status and a current business time window, without GPS claims', () => {
  const f = fixture(), original = save(f);
  for (const [status, instant, expectedStatus, count] of [
    ['active', '2026-10-18T23:59:59Z', 'needs_verification', 0],
    ['active', '2026-10-19T00:00:00Z', 'active', 3],
    ['active', '2026-10-19T07:59:59Z', 'active', 3],
    ['active', '2026-10-19T08:00:00Z', 'needs_verification', 0],
    ['planned', '2026-10-19T04:00:00Z', 'scheduled', 0],
    ['planned', '2026-10-19T09:00:00Z', 'needs_verification', 0],
    ['finished', '2026-10-19T04:00:00Z', 'finished', 0],
    ['cancelled', '2026-10-19T04:00:00Z', 'cancelled', 0],
  ]) {
    const state = structuredClone(original); state.operations[0].status = status;
    const result = deriveFacility(state, [], f.documents, { now: instant });
    assert.equal(result.operations[0].derived.status, expectedStatus);
    assert.equal(result.activity.recordedWorkPeople, count);
    assert.equal(result.units[0].activity.recordedWorkPeople, count);
    assert.equal(result.physicalState, 'not_connected');
  }
  const result = view(original, f);
  assert.ok(result.activity.note.includes('同人跨票未去重')); assert.ok(result.activity.note.includes('不是人员定位'));
});

test('per-unit and project summaries aggregate one contractor/permit record once and keep work evaluation separate', () => {
  const f = fixture();
  f.input.operations.push({ ...f.operation, id: 'op-b', unitId: f.input.units[1].id, contractor: '', permitNo: 'P-002', peopleCount: 2 });
  const result = view(save(f), f);
  assert.equal(result.activity.operationCount, 2); assert.equal(result.activity.activeOperations, 2); assert.equal(result.activity.recordedWorkPeople, 5);
  assert.equal(result.activity.contractorOperations, 1); assert.equal(result.activity.ownOperations, 1);
  assert.deepEqual(result.units.map(unit => unit.activity.recordedWorkPeople), [3, 2]);
  assert.ok(result.units.every(unit => unit.derived.status === 'unlinked'));
  assert.equal(result.derived.linkedCases, 0);
});

test('omitted operations preserve registrations exactly and unit deletion cannot orphan retained records', () => {
  const f = fixture(), existing = save(f), before = structuredClone(existing);
  delete f.input.operations;
  const saved = validateFacilityInput(f.input, { ...f, existing, now: '2026-10-20T00:00:00Z' });
  assert.deepEqual(saved.operations, existing.operations); assert.deepEqual(existing, before);
  f.input.units = f.input.units.slice(1);
  assert.throws(() => validateFacilityInput(f.input, { ...f, existing }), error => error.code === 'FACILITY_OPERATION_UNIT_IN_USE');
  f.input.operations = [];
  assert.deepEqual(validateFacilityInput(f.input, { ...f, existing }).operations, []);
});

test('operation updates retain original recorded time and update only genuinely changed records', () => {
  const f = fixture(), existing = save(f), later = '2026-10-20T04:00:00.000Z';
  const unchanged = validateFacilityInput({ ...f.input, operations: existing.operations }, { ...f, existing, now: later });
  assert.equal(unchanged.operations[0].updatedAt, now);
  const changed = validateFacilityInput({ ...f.input, operations: [{ ...existing.operations[0], status: 'finished' }] }, { ...f, existing, now: later });
  assert.equal(changed.operations[0].recordedAt, now); assert.equal(changed.operations[0].updatedAt, later);
});

test('same permit number cannot inflate concurrent registrations across units or contractor rows', () => {
  const f = fixture();
  f.input.operations.push({ ...f.operation, id: 'op-b', unitId: f.input.units[1].id, permitNo: ' p-001 ', contractor: '另一个承包商' });
  assert.throws(() => save(f), error => error.code === 'DUPLICATE_FACILITY_PERMIT');
  f.input.operations[1].status = 'cancelled'; assert.equal(save(f).operations.length, 2);
  f.input.operations[1].status = 'active'; f.input.operations[1].startAt = '2026-10-19T16:00:00+08:00'; f.input.operations[1].endAt = '2026-10-19T17:00:00+08:00';
  assert.equal(save(f).operations.length, 2);
});

test('missing permit numbers are a record prompt rather than duplicate tickets or a violation verdict', () => {
  const f = fixture(); f.operation.permitNo = '';
  f.input.operations.push({ ...f.operation, id: 'op-b', peopleCount: 1 });
  const result = view(save(f), f);
  assert.equal(result.activity.recordedWorkPeople, 4); assert.equal(result.activity.permitPendingOperations, 2);
  assert.ok(result.operations.every(operation => operation.derived.permitStatus === 'pending'));
  assert.equal(Object.hasOwn(result.activity, 'violationCount'), false);
});

test('invalid counts, non-ISO or reversed times, duplicated IDs and unknown statuses cannot be persisted', () => {
  for (const change of [
    operation => { operation.peopleCount = 0; }, operation => { operation.peopleCount = 1000; }, operation => { operation.peopleCount = 1.5; }, operation => { operation.peopleCount = '3'; },
    operation => { operation.startAt = '2026-10-19T08:00'; }, operation => { operation.startAt = '2026-02-30T08:00:00Z'; },
    operation => { operation.endAt = operation.startAt; }, operation => { operation.endAt = '2026-10-18T08:00:00Z'; },
    operation => { operation.status = 'safe'; }, operation => { operation.unitId = 'foreign-unit'; },
  ]) { const f = fixture(); change(f.operation); assert.throws(() => save(f), error => error.status === 422); }
  const f = fixture(); f.input.operations.push({ ...f.operation });
  assert.throws(() => save(f), error => error.code === 'DUPLICATE_FACILITY_OPERATION');
});

test('foreign, nonexistent, unparsed evidence and invented source locators fail before save', () => {
  for (const change of [
    f => { f.permit.projectId = 'project-b'; }, f => { f.operation.sourceDocumentId = 'nonexistent'; },
    f => { f.permit.status = 'processing'; }, f => { f.operation.sourceLocator = '第999行'; },
    f => { f.operation.sourceDocumentId = ''; },
  ]) { const f = fixture(); change(f); assert.throws(() => save(f), error => error.code === 'INVALID_FACILITY_OPERATION_EVIDENCE'); }
});

test('reparsed permit text or original hash mismatch is visible without deleting the registration or inventing live counts', () => {
  for (const change of [
    f => { f.permit.segments[0].text = '同定位但不同票证内容'; }, f => { f.permit.sha256 = 'changed-hash'; },
    f => { f.documents = [f.document]; },
  ]) {
    const f = fixture(), state = save(f), before = structuredClone(state); change(f);
    const result = view(state, f);
    assert.equal(result.operations[0].derived.evidenceStatus, 'needs_verification');
    assert.equal(result.activity.needsVerificationOperations, 1);
    assert.equal(result.activity.recordedWorkPeople, 3); // Still explicitly registered person-times, not independently verified presence.
    assert.deepEqual(state, before);
  }
});

test('saving another operation does not silently refresh an unchanged reference or clear its evidence warning', () => {
  const f = fixture(), existing = save(f), later = '2026-10-19T05:00:00.000Z';
  f.permit.segments[0].text = '重新解析后的票证内容，与原登记证据不同。';
  f.permit.sha256 = 'revised-permit-hash';
  const unchanged = { ...existing.operations[0], sourceVersion: f.permit.sha256, sourceExcerpt: f.permit.segments[0].text };
  const other = { ...f.operation, id: 'op-b', permitNo: 'P-002', sourceDocumentId: '', sourceLocator: '', workName: '另一项检修' };
  const saved = { ...existing, ...validateFacilityInput({ ...f.input, operations: [unchanged, other] }, { ...f, existing, now: later }) };
  assert.deepEqual(saved.operations[0], existing.operations[0]);
  assert.equal(saved.operations[1].recordedAt, later);
  assert.equal(view(saved, f).operations[0].derived.evidenceStatus, 'needs_verification');
  assert.equal(view(saved, f).activity.needsVerificationOperations, 1);
});

test('old same-reference evidence may be retained when its locator disappears but explicit review requires a real current anchor', () => {
  for (const change of [f => { f.permit.segments = []; }, f => { f.permit.status = 'parse_failed'; }]) {
    const f = fixture(), existing = save(f); change(f);
    const other = { ...f.operation, id: 'op-b', permitNo: 'P-002', sourceDocumentId: '', sourceLocator: '' };
    const input = { ...f.input, operations: [existing.operations[0], other] };
    const saved = { ...existing, ...validateFacilityInput(input, { ...f, existing }) };
    assert.deepEqual(saved.operations[0], existing.operations[0]);
    assert.equal(view(saved, f).operations[0].derived.evidenceStatus, 'needs_verification');
    input.operations[0] = { ...existing.operations[0], evidenceReviewed: true };
    assert.throws(() => validateFacilityInput(input, { ...f, existing }), error => error.code === 'INVALID_FACILITY_OPERATION_EVIDENCE');
  }
});

test('explicit per-record evidence review refreshes the source snapshot without persisting the command flag', () => {
  const f = fixture(), existing = save(f), later = '2026-10-19T05:00:00.000Z';
  f.permit.segments[0].text = '人工重新核对的当前票证内容。'; f.permit.sha256 = 'reviewed-permit-hash';
  const input = { ...f.input, operations: [{ ...existing.operations[0], evidenceReviewed: true }] };
  const saved = { ...existing, ...validateFacilityInput(input, { ...f, existing, now: later }) };
  assert.equal(saved.operations[0].sourceVersion, f.permit.sha256); assert.equal(saved.operations[0].sourceExcerpt, f.permit.segments[0].text);
  assert.equal(saved.operations[0].recordedAt, now); assert.equal(saved.operations[0].updatedAt, later);
  assert.equal(Object.hasOwn(saved.operations[0], 'evidenceReviewed'), false);
  assert.equal(view(saved, f).operations[0].derived.evidenceStatus, 'available');
  input.operations[0].evidenceReviewed = 'true';
  assert.throws(() => validateFacilityInput(input, { ...f, existing }), error => error.code === 'INVALID_FACILITY_OPERATION_EVIDENCE');
});

test('changing an existing reference requires a valid new anchor and never bypasses project ownership', () => {
  const f = fixture(), existing = save(f);
  f.permit.segments.push({ locator: '第2行', text: '新选择的证据位置。' });
  const input = { ...f.input, operations: [{ ...existing.operations[0], sourceLocator: '第2行' }] };
  const saved = validateFacilityInput(input, { ...f, existing });
  assert.equal(saved.operations[0].sourceExcerpt, '新选择的证据位置。');
  input.operations[0].sourceLocator = '不存在的位置';
  assert.throws(() => validateFacilityInput(input, { ...f, existing }), error => error.code === 'INVALID_FACILITY_OPERATION_EVIDENCE');
  input.operations[0].sourceLocator = existing.operations[0].sourceLocator; f.permit.projectId = 'project-b';
  assert.throws(() => validateFacilityInput(input, { ...f, existing }), error => error.code === 'INVALID_FACILITY_OPERATION_EVIDENCE');
});
