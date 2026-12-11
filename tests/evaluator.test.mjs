import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCase, validateCase, RULE_VERSION } from '../server/evaluator.mjs';

const clock = { today: '2026-10-19', now: '2026-10-19T02:00:00.000Z' };
function fixture() {
  const documents = ['policy', 'procedure', 'roster', 'ledger', 'training'].map(id => ({
    id, projectId: 'project-a', sha256: `hash-${id}`, status: 'parsed',
    segments: [{ locator: '第1页', text: `真实测试文本 ${id}` }],
  }));
  const data = {
    projectId: 'project-a', applicability: 'applicable', applicabilityNote: '',
    procedureNumber: 'SOP-001', version: 'V3', effectiveDate: '2026-10-17', inUse: true,
    procedureDocumentId: 'procedure', procedureLocator: '第1页',
    policyDocumentId: 'policy', policyLocator: '第1页', requirementConfirmed: true,
    beforeUseRequired: true, assessmentRequired: true,
    rosterDocumentId: 'roster', rosterLocator: '第1页',
    people: [{ id: 'P001', name: '张明' }, { id: 'P002', name: '王宁' }],
    training: [
      { id: 'TR001', personId: 'P001', version: 'V3', date: '2026-10-16', passed: true, documentId: 'training', locator: '第1页' },
      { id: 'TR002', personId: 'P002', version: 'V3', date: '2026-10-16', passed: true, documentId: 'training', locator: '第1页' },
    ],
    coverage: { status: 'complete', from: '2026-10-01', to: '2026-10-19', sourceDocumentIds: ['ledger'], note: '本场所本规程受影响人员在所列期间的完整培训台账，已由企业核实。' },
    businessStatus: 'closed', notes: '',
  };
  return { data, documents };
}
const run = ({ data, documents }) => evaluateCase(data, documents, clock);
const has = (evaluation, key) => evaluation.findings.some(finding => finding.key === key);

test('a complete evidenced case links one original into multiple archive elements', () => {
  const f = fixture(), output = run(f);
  assert.equal(output.status, 'complete');
  assert.equal(output.ruleVersion, RULE_VERSION);
  assert.deepEqual(output.counts, { people: 2, matched: 2, missing: 0 });
  assert.deepEqual(output.historicalIssues, []);
  assert.deepEqual(output.archiveLinks.filter(link => link.documentId === 'training').map(link => link.element).sort(), ['4.15', '4.5']);
  assert.equal(new Set(output.archiveLinks.map(link => `${link.documentId}:${link.element}`)).size, output.archiveLinks.length);
  assert.match(output.scope, /不等于全部法律合规/);
});

test('a closed business task does not hide a confirmed record gap', () => {
  const f = fixture(); f.data.training.pop();
  const output = run(f);
  assert.equal(output.status, 'gap');
  assert.deepEqual(output.missingPeople.map(person => person.id), ['P002']);
  assert.match(output.reason, /不能据此断言实际未培训/);
});

test('old-version training cannot satisfy the new version', () => {
  const f = fixture(); f.data.training[1].version = 'V2';
  const output = run(f);
  assert.equal(output.status, 'gap');
  assert.match(output.missingPeople[0].reason, /旧版本/);
});

test('same names with different stable IDs are not merged', () => {
  const f = fixture(); f.data.people[1].name = '张明'; f.data.training.pop();
  const output = run(f);
  assert.equal(output.status, 'gap');
  assert.equal(output.counts.people, 2);
  assert.equal(output.missingPeople[0].id, 'P002');
});

test('late upload does not make earlier actual training late', () => {
  const f = fixture(); f.documents.forEach(doc => { doc.createdAt = '2026-10-19T01:00:00Z'; });
  const output = run(f);
  assert.equal(output.status, 'complete');
  assert.equal(output.matchedPeople.some(person => person.late), false);
});

test('training actually done after activation satisfies current records but preserves a historical issue', () => {
  const f = fixture(); f.data.training[1].date = '2026-10-18';
  const output = run(f);
  assert.equal(output.status, 'complete');
  assert.equal(output.matchedPeople[1].late, true);
  assert.equal(output.historicalIssues.length, 1);
  assert.match(output.label, /历史问题/);
  assert.match(output.historicalIssues[0], /不消除/);
});

test('earlier qualified record is selected if another later record is also supplied', () => {
  const f = fixture(); f.data.training.push({ ...f.data.training[0], id: 'TR003', date: '2026-10-18' });
  assert.equal(run(f).historicalIssues.length, 0);
});

test('unknown ledger coverage cannot become a gap or complete', () => {
  for (const withRecords of [true, false]) {
    const f = fixture(); f.data.coverage.status = 'unknown'; if (!withRecords) f.data.training = [];
    const output = run(f);
    assert.equal(output.status, 'pending');
    assert.ok(has(output, 'coverage'));
  }
});

test('declaring coverage complete without note, dates or existing source stays pending', () => {
  for (const edit of [f => { f.data.coverage.note = ''; }, f => { f.data.coverage.from = ''; }, f => { f.data.coverage.sourceDocumentIds = []; }, f => { f.data.coverage.sourceDocumentIds = ['missing']; }]) {
    const f = fixture(); edit(f); assert.equal(run(f).status, 'pending');
  }
});

test('coverage must include the activation date', () => {
  const f = fixture(); f.data.coverage.from = '2026-10-18';
  assert.ok(has(run(f), 'coverage_activation'));
  assert.equal(run(f).status, 'pending');
});

test('future complete coverage is not accepted as evidence', () => {
  const f = fixture(); f.data.coverage.to = '2026-10-20';
  assert.ok(has(run(f), 'coverage_future'));
});

test('adopted training records must be within the declared coverage window', () => {
  const f = fixture(); f.data.training[1].date = '2026-09-28';
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'record_outside_coverage:P002'));
});

test('missing document never counts as a valid training evidence', () => {
  const f = fixture(); f.data.training[1].documentId = 'missing';
  const output = run(f);
  assert.equal(output.status, 'pending');
  assert.equal(output.counts.matched, 1);
  assert.ok(output.archiveLinks.every(link => link.documentId !== 'missing'));
});

test('document in another project is not accepted if the project boundary is supplied', () => {
  const f = fixture(); f.documents.find(doc => doc.id === 'training').projectId = 'project-b';
  assert.equal(run(f).status, 'pending');
  assert.equal(run(f).matchedPeople.length, 0);
});

test('a locator must match a nonempty actual segment, not an invented page', () => {
  const f = fixture(); f.data.training[1].locator = '第999页';
  assert.equal(run(f).status, 'pending');
  assert.equal(run(f).matchedPeople.length, 1);
  f.data.training[1].locator = '第1页'; f.documents.find(doc => doc.id === 'training').segments[0].text = '';
  assert.equal(run(f).matchedPeople.length, 0);
});

test('unparsed evidence cannot be promoted by manually supplying a locator', () => {
  const f = fixture(); f.documents.find(doc => doc.id === 'training').status = 'needs_ocr';
  assert.equal(run(f).status, 'pending');
  assert.equal(run(f).matchedPeople.length, 0);
});

test('policy must be confirmed and point to an actual source segment', () => {
  for (const edit of [f => { f.data.requirementConfirmed = false; }, f => { f.data.policyDocumentId = ''; }, f => { f.data.policyLocator = 'fake'; }]) {
    const f = fixture(); edit(f); assert.equal(run(f).status, 'pending');
  }
});

test('unknown assessment rule or result cannot be interpreted as no assessment needed', () => {
  const f = fixture(); f.data.assessmentRequired = null; assert.equal(run(f).status, 'pending');
  f.data.assessmentRequired = true; f.data.training[1].passed = null;
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'assessment_unknown:P002'));
});

test('failed required assessment is an evidenced requirement gap', () => {
  const f = fixture(); f.data.training[1].passed = false;
  assert.equal(run(f).status, 'gap');
  assert.match(run(f).missingPeople[0].reason, /未通过/);
});

test('explicit no-assessment requirement permits unknown assessment without inventing it', () => {
  const f = fixture(); f.data.assessmentRequired = false; f.data.training.forEach(record => { record.passed = null; });
  assert.equal(run(f).status, 'complete');
});

test('same-day training and activation needs a finer-grained time confirmation', () => {
  const f = fixture(); f.data.training[1].date = f.data.effectiveDate;
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'same_day:P002'));
});

test('future training cannot be counted as already completed', () => {
  const f = fixture(); f.data.training[1].date = '2026-10-20';
  assert.equal(run(f).status, 'pending');
  assert.equal(run(f).matchedPeople.length, 1);
});

test('not yet in use is not not-applicable and does not invent an overdue gap', () => {
  const f = fixture(); f.data.inUse = false; f.data.effectiveDate = '2026-10-25'; f.data.training = [];
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'training_pending'));
});

test('absence of a before-use requirement is not an invented deadline', () => {
  const f = fixture(); f.data.beforeUseRequired = false; f.data.training = [];
  assert.equal(run(f).status, 'pending');
  f.data.training = fixture().data.training;
  assert.equal(run(f).status, 'complete');
});

test('empty roster and unknown activation never show complete', () => {
  for (const edit of [f => { f.data.people = []; }, f => { f.data.people[0].id = ''; }, f => { f.data.inUse = null; }, f => { f.data.effectiveDate = ''; }]) {
    const f = fixture(); edit(f); assert.equal(run(f).status, 'pending');
  }
});

test('explicit not-applicable requires confirmed anchored basis and explanation', () => {
  const f = fixture(); f.data.applicability = 'not_applicable';
  assert.equal(run(f).status, 'pending');
  f.data.applicabilityNote = '本次仅文档编号更正，不改变操作方法；按所引制度确认不触发此项培训。';
  assert.equal(run(f).status, 'not_applicable');
  f.data.requirementConfirmed = false;
  assert.equal(run(f).status, 'pending');
});

test('unknown applicability stays pending despite otherwise complete fields', () => {
  const f = fixture(); f.data.applicability = 'unknown';
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'applicability_unknown'));
  delete f.data.applicability;
  assert.equal(run(f).status, 'pending');
});

test('validates real calendar dates, duplicate identities and typed booleans', () => {
  const f = fixture(); f.data.effectiveDate = '2026-02-31';
  assert.equal(validateCase(f.data).valid, false);
  assert.equal(run(f).status, 'pending');
  f.data.effectiveDate = '2026-10-17'; f.data.people[1].id = 'P001';
  assert.equal(validateCase(f.data).valid, false);
  f.data.people[1].id = 'P002'; f.data.beforeUseRequired = 'false';
  assert.equal(validateCase(f.data).valid, false);
});

test('duplicate training IDs cannot silently select one record', () => {
  const f = fixture(); f.data.training[1].id = 'TR001';
  assert.equal(validateCase(f.data).valid, false);
  assert.equal(run(f).status, 'pending');
});

test('incomplete drafts are valid to save and evaluate as pending', () => {
  assert.equal(validateCase({}).valid, true);
  assert.equal(evaluateCase({}, [], clock).status, 'pending');
  assert.equal(validateCase(null).valid, false);
  assert.equal(evaluateCase(null, [], clock).status, 'pending');
});

test('evaluation is repeatable, does not mutate inputs, and digest ignores evaluation wall clock', () => {
  const f = fixture(), before = structuredClone(f);
  const first = run(f), second = run(f);
  assert.deepEqual(first, second);
  assert.deepEqual(f, before);
  const later = evaluateCase(f.data, f.documents, { ...clock, now: '2026-10-19T03:00:00Z' });
  assert.equal(first.inputsDigest, later.inputsDigest);
  f.data.training[1].version = 'V2';
  assert.notEqual(first.inputsDigest, run(f).inputsDigest);
});

test('Asia/Shanghai clock determines date at the UTC date boundary', () => {
  const f = fixture();
  const output = evaluateCase(f.data, f.documents, { now: '2026-10-18T17:00:00Z' });
  assert.match(output.scope, /评价日 2026-10-19/);
});

test('an unconfirmed policy cannot create a confirmed historical requirement breach', () => {
  const f = fixture(); f.data.requirementConfirmed = false; f.data.training[1].date = '2026-10-18';
  const output = run(f);
  assert.equal(output.status, 'pending');
  assert.deepEqual(output.historicalIssues, []);
});

test('unrelated documents and document ordering do not change this case input digest', () => {
  const f = fixture(), original = run(f).inputsDigest;
  f.documents.reverse();
  f.documents.push({ id: 'unrelated', projectId: 'project-a', status: 'parsed', segments: [{ locator: 'page-1', text: 'Other case' }] });
  assert.equal(run(f).inputsDigest, original);
  f.documents.find(doc => doc.id === 'training').sha256 = 'changed';
  assert.notEqual(run(f).inputsDigest, original);
});

test('already in use with a future activation date is a fact conflict', () => {
  const f = fixture(); f.data.effectiveDate = '2026-10-25';
  const output = run(f);
  assert.equal(output.status, 'pending');
  assert.ok(has(output, 'activation_conflict'));
});

test('truncated ledger cannot substantiate complete coverage', () => {
  const f = fixture(); f.documents.find(doc => doc.id === 'ledger').partial = true;
  assert.equal(run(f).status, 'pending');
  assert.ok(has(run(f), 'coverage'));
});

test('a visible anchor in partially parsed document can still support an individual record', () => {
  const f = fixture(); f.documents.find(doc => doc.id === 'training').partial = true;
  assert.equal(run(f).status, 'complete');
  assert.equal(run(f).matchedPeople.length, 2);
});

test('business status accepts only known independent lifecycle values', () => {
  const f = fixture(); f.data.businessStatus = 'compliant';
  assert.equal(validateCase(f.data).valid, false);
  f.data.businessStatus = 'in_progress';
  assert.equal(run(f).status, 'complete');
});
