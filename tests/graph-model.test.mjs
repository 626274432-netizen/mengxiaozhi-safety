import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { evaluateCase } from '../server/evaluator.mjs';
import { deriveFacility } from '../server/facility.mjs';
import { buildDesignReview } from '../server/design-review.mjs';

const source = await readFile(new URL('../dist/assets/graph-model.js', import.meta.url), 'utf8');
const context = vm.createContext({ window: {} });
vm.runInContext(source, context, { filename: 'graph-model.js' });
const model = context.window.MXZGraphModel;
const asJSON = value => JSON.parse(JSON.stringify(value));
const clock = { today: '2026-10-19', now: '2026-10-19T02:00:00Z' };
const options = { scope: 'all', status: 'all', query: '' };

function fixture() {
  const project = { id: 'project-a', name: '虚构测试企业', site: '测试车间', industry: '危险化学品', city: '鄂尔多斯市' };
  const documents = ['policy', 'procedure', 'roster', 'ledger', 'training'].map(id => ({ id, projectId: project.id, name: `${id}.txt`, status: 'parsed', sha256: `hash-${id}`, segments: [{ locator: '第1行', text: `合成资料 ${id}` }] }));
  const data = {
    applicability: 'applicable', applicabilityNote: '', procedureNumber: 'SOP-001', version: 'V3', effectiveDate: '2026-10-17', inUse: true,
    policyDocumentId: 'policy', policyLocator: '第1行', requirementConfirmed: true, beforeUseRequired: true, assessmentRequired: true,
    procedureDocumentId: 'procedure', procedureLocator: '第1行', rosterDocumentId: 'roster', rosterLocator: '第1行',
    people: [{ id: 'P001', name: '张甲' }, { id: 'P002', name: '李乙' }],
    training: [{ id: 'TR001', personId: 'P001', version: 'V3', date: '2026-10-16', passed: true, documentId: 'training', locator: '第1行' }],
    coverage: { status: 'complete', from: '2026-10-01', to: '2026-10-19', sourceDocumentIds: ['ledger'], note: '合成样本，已确认该场所两名人员对应规程的所列期间台账完整。' }, businessStatus: 'closed', notes: '',
  };
  const item = { id: 'case-a', projectId: project.id, title: '投料规程修订', createdAt: '2026-10-01', data, evaluation: evaluateCase(data, documents, clock) };
  return { project, documents, cases: [item], evaluations: [], summary: {} };
}
function reevaluate(snapshot, item = snapshot.cases[0]) { item.evaluation = evaluateCase(item.data, snapshot.documents, clock); }
function complete(snapshot) {
  snapshot.cases[0].data.training.push({ id: 'TR002', personId: 'P002', version: 'V3', date: '2026-10-16', passed: true, documentId: 'training', locator: '第1行' });
  reevaluate(snapshot); return snapshot;
}
function twoCases() {
  const s = fixture(), second = structuredClone(complete(fixture()).cases[0]);
  second.id = 'case-b'; second.title = '装卸规程优化'; second.createdAt = '2026-10-02';
  s.cases.push(second); return s;
}
function assertConnected(graph) {
  const ids = new Set(graph.nodes.map(n => n.id));
  graph.links.forEach(link => { assert.ok(ids.has(link.source), link.id); assert.ok(ids.has(link.target), link.id); });
  graph.nodes.forEach(node => assert.ok(graph.links.some(link => link.source === node.id || link.target === node.id), `isolated ${node.id}`));
}

test('classic script exposes one pure model API and supports CommonJS-style VM loading', () => {
  assert.equal(typeof model.build, 'function');
  const common = vm.createContext({ module: { exports: {} } }); vm.runInContext(source, common);
  assert.equal(typeof common.module.exports.build, 'function');
});

test('empty or projectless inputs create no invented cases, records or regulatory nodes', () => {
  for (const snapshot of [undefined, null, {}, { project: { id: 'p', name: 'empty' }, documents: [], cases: [] }]) {
    const graph = model.build(snapshot);
    assert.equal(graph.nodes.length, 0);
    assert.equal(graph.links.length, 0);
    assert.equal(graph.counts.cases, 0);
  }
});

test('a real gap case expands actual people, versions, originals, anchors and archive links', () => {
  const s = fixture(), graph = model.build(s, options);
  assert.equal(graph.counts.cases, 1);
  assert.equal(graph.counts.people, 2);
  assert.equal(graph.counts.trainingRecords, 1);
  assert.equal(graph.counts.documents, 5);
  assert.equal(graph.counts.gapCases, 1);
  for (const kind of ['project', 'case', 'policy', 'procedure', 'roster', 'coverage', 'person', 'training', 'document', 'evidence', 'version', 'finding', 'archive', 'requirement']) assert.ok(graph.nodes.some(node => node.kind === kind), kind);
  assert.ok(graph.nodes.every(node => !['law', 'regulation'].includes(node.kind)));
  assertConnected(graph);
});

test('normal nodes have one task color and confirmed gap nodes are red', () => {
  const graph = model.build(fixture(), options), group = graph.groups[0];
  for (const node of graph.nodes.filter(node => node.caseId === group.id && node.status === 'normal')) assert.equal(node.color, group.color);
  for (const node of graph.nodes.filter(node => node.status === 'gap')) assert.equal(node.color, model.COLORS.gap);
  const missingPerson = graph.nodes.find(node => node.kind === 'person' && node.personId === 'P002');
  assert.equal(missingPerson.status, 'gap');
  assert.match(missingPerson.detail, /未匹配/);
});

test('unknown coverage keeps unmatched people pending, never red noncompliance', () => {
  const s = fixture(); s.cases[0].data.coverage.status = 'unknown'; reevaluate(s);
  const graph = model.build(s);
  assert.equal(graph.counts.gapNodes, 0);
  assert.equal(graph.counts.pendingCases, 1);
  const missing = graph.nodes.find(node => node.kind === 'person' && node.personId === 'P002');
  assert.equal(missing.status, 'pending'); assert.equal(missing.color, model.COLORS.pending);
});

test('a complete current result retains red historical nodes and a separate currentStatus', () => {
  const s = complete(fixture()); s.cases[0].data.training[1].date = '2026-10-18'; reevaluate(s);
  const graph = model.build(s, { status: 'issues' });
  assert.equal(graph.counts.completeCases, 1);
  assert.equal(graph.counts.historicalCases, 1);
  assert.ok(graph.counts.historicalNodes > 0);
  const task = graph.nodes.find(n => n.kind === 'case');
  assert.equal(task.currentStatus, 'complete'); assert.equal(task.status, 'historical');
  assert.equal(task.color, model.COLORS.historical);
  assert.ok(graph.nodes.find(n => n.kind === 'historical').detail.includes('不消除'));
  assertConnected(graph);
});

test('not-applicable cases do not manufacture missing training obligations', () => {
  const s = fixture(); Object.assign(s.cases[0].data, { applicability: 'not_applicable', applicabilityNote: '只更正文号，不涉及操作方法变更。' }); reevaluate(s);
  const graph = model.build(s, { scope: 'case', caseId: 'case-a' });
  assert.equal(graph.counts.notApplicableCases, 1);
  assert.equal(graph.counts.pendingNodes, 0);
  assert.equal(graph.counts.gapNodes, 0);
  assert.equal(graph.nodes.find(n => n.kind === 'case').color, model.COLORS.not_applicable);
  assert.equal(graph.nodes.some(n => n.kind === 'training' || n.kind === 'person'), false);
  assert.equal(model.build(s, { scope: 'case', caseId: 'case-a', status: 'issues' }).nodes.length, 0);
});

test('unparsed or partially parsed originals stay yellow and cannot be a complete coverage node', () => {
  const s = complete(fixture()); s.documents.find(d => d.id === 'ledger').partial = true;
  const graph = model.build(s);
  const ledger = graph.nodes.find(n => n.kind === 'document' && n.documentId === 'ledger');
  assert.equal(ledger.status, 'pending'); assert.equal(ledger.color, model.COLORS.pending);
  assert.equal(graph.nodes.find(n => n.kind === 'coverage').status, 'pending');
  const task = graph.nodes.find(n => n.kind === 'case');
  assert.equal(task.currentStatus, 'complete'); assert.equal(task.status, 'pending');
});

test('foreign cases and originals are excluded without leaking names or download actions', () => {
  const s = fixture();
  s.documents.push({ id: 'foreign-secret', projectId: 'project-b', name: 'DO_NOT_LEAK', status: 'parsed', segments: [{ locator: 'secret', text: 'SECRET_TEXT' }] });
  s.cases.push({ ...structuredClone(s.cases[0]), id: 'foreign-case', projectId: 'project-b', title: 'FOREIGN_CASE' });
  s.cases[0].data.policyDocumentId = 'foreign-secret'; s.cases[0].data.policyLocator = 'secret';
  s.cases[0].evaluation.archiveLinks.push({ documentId: 'foreign-secret', element: '4.5', reason: 'bad link' });
  const graph = model.build(s), serialized = JSON.stringify(graph);
  assert.equal(graph.counts.totalCases, 1);
  assert.equal(serialized.includes('DO_NOT_LEAK'), false); assert.equal(serialized.includes('SECRET_TEXT'), false); assert.equal(serialized.includes('FOREIGN_CASE'), false);
  assert.ok(graph.nodes.every(node => node.documentId !== 'foreign-secret'));
  assert.ok(graph.nodes.some(node => node.kind === 'requirement' && node.status === 'pending' && node.label === '原件待关联'));
});

test('unknown document references are pending requirements, never fake document identities', () => {
  const s = fixture(); s.cases[0].data.training[0].documentId = 'missing'; reevaluate(s);
  const graph = model.build(s);
  assert.ok(graph.nodes.every(node => node.documentId !== 'missing'));
  const pending = graph.nodes.filter(node => node.kind === 'requirement' && node.label === '原件待关联');
  assert.ok(pending.length > 0);
  assert.ok(pending.every(node => node.status === 'pending' && !node.action));
});

test('fabricated locator is shown as uncertain and real locator preserves original text', () => {
  const s = fixture(); s.cases[0].data.policyLocator = '第999行'; reevaluate(s);
  const graph = model.build(s);
  const wrong = graph.nodes.find(n => n.kind === 'evidence' && n.locator === '第999行');
  assert.equal(wrong.status, 'pending');
  const real = graph.nodes.find(n => n.kind === 'evidence' && n.documentId === 'procedure');
  assert.equal(real.detail, '合成资料 procedure');
  assert.equal(real.action.locator, '第1行');
});

test('archives are emitted only for real evaluation archiveLinks and valid project originals', () => {
  const s = fixture(); s.cases[0].evaluation.archiveLinks = [];
  let graph = model.build(s); assert.equal(graph.nodes.some(n => n.kind === 'archive'), false); assert.equal(graph.counts.archiveLinks, 0);
  s.cases[0].evaluation.archiveLinks = [{ documentId: 'training', element: '4.5', reason: '已核对关联' }, { documentId: 'missing', element: '4.9' }, { documentId: 'training', element: '4.99' }];
  graph = model.build(s);
  assert.equal(graph.nodes.filter(n => n.kind === 'archive').length, 1);
  assert.equal(graph.nodes.find(n => n.kind === 'archive').element, '4.5');
  assert.equal(graph.counts.archiveLinks, 1);
});

test('same original may have visual references in two tasks while document identity and counts remain unique', () => {
  const graph = model.build(twoCases());
  const trainingRefs = graph.nodes.filter(n => n.kind === 'document' && n.documentId === 'training');
  assert.equal(trainingRefs.length, 2);
  assert.notEqual(trainingRefs[0].id, trainingRefs[1].id);
  assert.equal(graph.counts.documents, 5);
  assert.equal(graph.counts.personNodes, 4); assert.equal(graph.counts.people, 2);
  assert.ok(trainingRefs.every(n => n.detail.includes('不复制原件') || n.detail.includes('同一原件')));
});

test('case filter preserves colors assigned in all scope', () => {
  const s = twoCases(), all = model.build(s), one = model.build(s, { scope: 'case', caseId: 'case-b' });
  assert.equal(one.groups[0].color, all.groups.find(g => g.id === 'case-b').color);
  assert.equal(one.counts.cases, 1); assert.equal(one.counts.totalCases, 2);
  assert.ok(one.nodes.every(n => !n.caseId || n.caseId === 'case-b'));
  assertConnected(one);
  assert.equal(model.build(s, { scope: 'case', caseId: 'not-present' }).nodes.length, 0);
});

test('query preserves the full matching task neighborhood instead of isolated hits', () => {
  const s = twoCases(), graph = model.build(s, { query: '装卸规程优化' });
  assert.equal(graph.counts.cases, 1); assert.equal(graph.groups[0].id, 'case-b');
  assert.ok(graph.nodes.some(n => n.kind === 'person')); assert.ok(graph.nodes.some(n => n.kind === 'document')); assert.ok(graph.nodes.some(n => n.kind === 'archive'));
  assertConnected(graph);
  const impossible = model.build(s, { query: 'ZZZZ-不存在' });
  assert.equal(impossible.nodes.length, 0); assert.equal(impossible.links.length, 0); assert.equal(impossible.counts.documents, 0);
});

test('issues filter retains task and supporting evidence, omitting a clean complete case', () => {
  const graph = model.build(twoCases(), { status: 'issues' });
  assert.equal(graph.counts.cases, 1);
  assert.equal(graph.groups[0].id, 'case-a');
  assert.ok(graph.nodes.some(n => n.kind === 'document' && n.status === 'normal'));
  assertConnected(graph);
});

test('unassigned real originals are attached to the project without inventing tasks', () => {
  const s = fixture(); s.cases = []; s.documents = [s.documents[0]];
  const graph = model.build(s);
  assert.equal(graph.counts.cases, 0); assert.equal(graph.counts.documents, 1);
  assert.equal(graph.nodes.length, 2); assert.equal(graph.links.length, 1);
  assertConnected(graph);
  assert.equal(model.build(s, { status: 'issues' }).nodes.length, 0);
  s.documents[0].status = 'needs_ocr';
  assert.equal(model.build(s, { status: 'issues' }).counts.pendingNodes, 1);
});

test('raw user text remains text and does not create HTML fragments in the model', () => {
  const s = fixture(); s.cases[0].title = '<img src=x onerror=alert(1)>';
  s.documents.find(d => d.id === 'policy').segments[0].text = '<script>not executed</script>';
  const graph = model.build(s);
  assert.equal(graph.nodes.find(n => n.kind === 'case').label, s.cases[0].title);
  assert.equal(graph.nodes.find(n => n.kind === 'evidence' && n.documentId === 'policy').detail, '<script>not executed</script>');
  assert.ok(graph.nodes.every(n => !Object.hasOwn(n, 'html')));
});

test('pure projection does not mutate snapshot and returns independent graph objects for renderer mutation', () => {
  const s = twoCases(), before = structuredClone(s), graph = model.build(s), initial = asJSON(graph);
  graph.links[0].source = graph.nodes[0]; graph.nodes[0].x = 42;
  const withAction = graph.nodes.find(n => n.action); withAction.action.type = 'mutated';
  assert.deepEqual(s, before);
  assert.deepEqual(asJSON(model.build(s)), initial);
});

test('every count describes visible objects, and historical/complete counts intentionally overlap', () => {
  const graph = model.build(twoCases());
  assert.equal(graph.counts.nodes, graph.nodes.length); assert.equal(graph.counts.links, graph.links.length);
  assert.equal(graph.counts.cases, graph.groups.length);
  assert.equal(graph.counts.issueNodes, graph.nodes.filter(n => ['gap', 'pending', 'historical'].includes(n.status)).length);
  assert.equal(graph.counts.archiveLinks, graph.links.filter(link => link.archiveLink).length);
  assert.equal(new Set(graph.nodes.map(n => n.id)).size, graph.nodes.length);
  assert.equal(new Set(graph.links.map(link => link.id)).size, graph.links.length);
});

test('UUID training IDs use associated person and actual date as a readable title without changing identity or matching', () => {
  const s = fixture(), internalId = '3444c48e-7b61-4e62-a811-91cb7c9c1701';
  s.cases[0].data.training[0].id = internalId; reevaluate(s);
  const graph = model.build(s), training = graph.nodes.find(node => node.kind === 'training');
  assert.equal(training.label, '张甲培训 · 2026-10-16');
  assert.equal(training.label.includes(internalId), false);
  assert.equal(training.trainingId, internalId);
  assert.ok(training.detail.includes(internalId));
  assert.equal(training.status, 'normal');
  const person = graph.nodes.find(node => node.kind === 'person' && node.personId === 'P001');
  assert.ok(graph.links.some(link => link.source === person.id && link.target === training.id));
});

test('explicit readable recordId is preferred and existing human-readable identifiers remain readable', () => {
  const s = fixture();
  assert.equal(model.build(s).nodes.find(node => node.kind === 'training').label, 'TR001');
  s.cases[0].data.training[0].recordId = '培训台账-2026-018';
  const graph = model.build(s), training = graph.nodes.find(node => node.kind === 'training');
  assert.equal(training.label, '培训台账-2026-018');
  assert.equal(training.trainingId, 'TR001');
  assert.equal(training.status, 'normal');
});

test('a UUID recordId is not shown as title and associated stable person number is used when name is absent', () => {
  const s = fixture();
  Object.assign(s.cases[0].data.training[0], { id: '3444c48e-7b61-4e62-a811-91cb7c9c1701', recordId: '4444c48e-7b61-4e62-a811-91cb7c9c1701' });
  s.cases[0].data.people[0].name = ''; reevaluate(s);
  const node = model.build(s).nodes.find(node => node.kind === 'training');
  assert.equal(node.label, 'P001培训 · 2026-10-16');
  assert.equal(node.label.includes('4444c48e'), false);
});

test('no person or date falls back to training record and does not invent a person relation or valid status', () => {
  const s = fixture();
  Object.assign(s.cases[0].data.training[0], { id: '3444c48e-7b61-4e62-a811-91cb7c9c1701', personId: 'unknown-person', date: '' });
  reevaluate(s);
  const graph = model.build(s), training = graph.nodes.find(node => node.kind === 'training');
  assert.equal(training.label, '培训记录');
  assert.equal(training.status, 'pending');
  const people = new Set(graph.nodes.filter(node => node.kind === 'person').map(node => node.id));
  assert.equal(graph.links.some(link => people.has(link.source) && link.target === training.id), false);
});

function designFixture() {
  const project = { id: 'design-project', name: '合成设计测试企业', industry: '危险化学品' };
  const document = { id: 'design-doc', projectId: project.id, name: '合成设计专篇.docx', status: 'parsed', sha256: 'design-sha', segments: [
    { locator: '第1段', text: '本次设计范围为一期甲醇车间；二期属于预留范围。' },
    { locator: '第2段', text: '正文记载罐区构成三级重大危险源。' },
    { locator: '表1行2', text: '安全评价报告意见采纳表记载二级重大危险源。' },
  ] };
  const evidence = i => ({ documentId: document.id, locator: document.segments[i].locator, quote: document.segments[i].text });
  return { project, documents: [document], cases: [], evaluations: [], facility: { projectId: project.id, units: [{ id: 'unit-1', name: '甲醇车间', kind: '生产', confirmed: true, documentId: document.id, locator: '第1段', excerpt: document.segments[0].text }] }, designReview: {
    status: 'available', sourceDocumentId: document.id, sourceName: document.name, sourceVersion: document.sha256, generatedBy: 'local_evidence_review',
    facts: [{ id: 'scope', title: '设计范围', value: '一期甲醇车间；二期预留', evidence: [evidence(0)] }],
    findings: [{ id: 'grade', title: '重大危险源分级口径待核', status: 'pending', detail: '正文与另一报告采纳表存在不同口径，待核对报告范围与现行辨识结果。', nextAction: '核对当前辨识报告', evidence: [evidence(1), evidence(2)] }],
    requests: [{ id: 'work', title: '当前作业资料', kind: 'permit', status: 'pending', reason: '尚未提供，不表示没做。' }, { id: 'policy', title: '运行制度', kind: 'policy', status: 'provided', reason: '仅收到此类别，充分性待核。' }],
    archiveLinks: [{ documentId: document.id, element: '4.4', reason: '参考归档' }], boundary: '设计描述和实际运行状态分别核对，不作违规结论。',
  } };
}

test('design-only snapshot has a distinct review group and real construction units without invented work or people', () => {
  const graph = model.build(designFixture());
  assert.equal(graph.counts.cases, 0); assert.equal(graph.counts.totalCases, 0);
  assert.equal(graph.counts.designReviews, 1); assert.equal(graph.counts.constructionUnits, 1);
  assert.equal(graph.counts.people, 0); assert.equal(graph.counts.trainingRecords, 0);
  assert.equal(graph.counts.documents, 1);
  assert.ok(graph.nodes.some(n => n.kind === 'design_review'));
  assert.ok(graph.nodes.some(n => n.kind === 'design_fact' && n.detail.includes('二期预留')));
  assert.ok(!graph.nodes.some(n => ['case', 'person', 'training', 'procedure'].includes(n.kind)));
  assertConnected(graph);
});

test('design question is red attention with a distinct pending status, never a compliance gap', () => {
  const graph = model.build(designFixture()), group = graph.groups[0];
  const question = graph.nodes.find(n => n.kind === 'design_finding');
  assert.equal(question.status, 'review_pending'); assert.equal(question.color, model.COLORS.review_pending);
  assert.match(question.detail, /不是违法/); assert.match(question.detail, /另一报告采纳表/);
  assert.equal(graph.counts.gapNodes, 0); assert.equal(graph.counts.gapCases, 0);
  assert.equal(graph.counts.designReviewNodes, 1);
  for (const node of graph.nodes.filter(n => n.groupId === group.id && n.status === 'normal')) assert.equal(node.color, group.color);
  assert.equal(graph.nodes.find(n => n.kind === 'material_request' && n.label === '当前作业资料').status, 'pending');
  assert.match(graph.nodes.find(n => n.kind === 'material_request' && n.label === '运行制度').detail, /充分性/);
});

test('design group filtering and construction queries preserve connected evidence without adding business cases', () => {
  const s = designFixture(), whole = model.build(s), id = whole.groups[0].id;
  for (const options of [{ scope: 'case', caseId: id }, { status: 'issues' }, { query: '甲醇车间' }]) {
    const graph = model.build(s, options); assert.equal(graph.counts.designReviews, 1); assert.equal(graph.counts.cases, 0); assert.equal(graph.nodes.length, whole.nodes.length); assertConnected(graph);
  }
  assert.equal(model.build(s, { query: '从未出现的名称' }).nodes.length, 0);
});

test('foreign or invalid design anchors cannot leak facts, questions or construction units', () => {
  const s = designFixture(); s.documents.push({ id: 'foreign-doc', projectId: 'foreign', name: 'PRIVATE_DOC', status: 'parsed', segments: [{ locator: 'secret', text: 'PRIVATE_TEXT' }] });
  s.designReview.facts.push({ id: 'bad', title: 'PRIVATE_FACT', value: 'PRIVATE_VALUE', evidence: [{ documentId: 'foreign-doc', locator: 'secret' }] });
  s.designReview.findings.push({ id: 'bad', title: 'PRIVATE_FINDING', evidence: [{ documentId: 'design-doc', locator: 'unknown' }] });
  s.facility.units.push({ id: 'bad', name: 'PRIVATE_UNIT', documentId: 'foreign-doc', locator: 'secret', confirmed: true });
  const graph = model.build(s); assert.doesNotMatch(JSON.stringify(graph), /PRIVATE_/); assert.equal(graph.counts.constructionUnits, 1);
  s.designReview.sourceDocumentId = 'foreign-doc';
  assert.equal(model.build(s).counts.designReviews, 0);
});

test('a changed source hash hides stale review conclusions until the backend regenerates review', () => {
  const s = designFixture(); s.documents[0].sha256 = 'new-source-version';
  const graph = model.build(s); assert.equal(graph.counts.designReviews, 0); assert.equal(graph.counts.designReviewNodes, 0);
  assert.equal(graph.counts.documents, 1); assert.ok(graph.nodes.some(n => n.kind === 'document'));
});

test('design quotes must come from current original segments and projection does not mutate input', () => {
  const s = designFixture(); s.designReview.facts[0].evidence[0].quote = 'INVENTED_QUOTE';
  const before = JSON.stringify(s), graph = model.build(s);
  assert.doesNotMatch(JSON.stringify(graph), /INVENTED_QUOTE/);
  assert.ok(graph.nodes.some(n => n.kind === 'evidence' && n.detail.includes('本次设计范围')));
  assert.equal(JSON.stringify(s), before);
});

test('design review and a real work case retain separate counts, scopes and existing evaluations', () => {
  const s = fixture(), d = designFixture();
  s.documents.push({ ...d.documents[0], projectId: s.project.id }); s.designReview = d.designReview;
  s.facility = { ...d.facility, projectId: s.project.id };
  const graph = model.build(s); assert.equal(graph.counts.cases, 1); assert.equal(graph.counts.designReviews, 1); assert.equal(graph.counts.gapCases, 1);
  const onlyCase = model.build(s, { scope: 'case', caseId: s.cases[0].id });
  assert.equal(onlyCase.counts.designReviews, 0); assert.equal(onlyCase.counts.cases, 1);
  assert.ok(!onlyCase.nodes.some(n => n.kind === 'facility_unit'));
});

function separationFixture() {
  const project = { id: 'project-distance' };
  const document = { id: 'doc-distance', projectId: project.id, name: '合成间距专篇', kind: 'design', status: 'parsed', sha256: 'source-v1', segments: [
    { locator: '段落1', text: '建设2#罐区及危废仓库。' },
    { locator: '表格1·行1', text: '项目装置 | 类别 | 方向 | 相邻工厂或设施 | 类别 | 实际距离（m） | 规范距离（m） | 设计符合性 | 设计规范' },
    { locator: '表格1·行2', text: '2#罐区 | 甲类 | 北 | 危废仓库 | 甲类 | 18.5 | 20 | 符合 | GB50160-2008第4.2.12条' },
  ] };
  const state = { projectId: project.id, sourceDocumentId: document.id, sourceVersion: document.sha256, units: ['2#罐区', '危废仓库'].map((name, i) => ({ id: `unit-${i}`, name, kind: '储存', confirmed: true, documentId: document.id, sourceVersion: document.sha256, locator: '段落1', excerpt: document.segments[0].text, caseIds: [] })) };
  const facility = deriveFacility(state, [], [document]);
  const designReview = buildDesignReview(project, [document], facility);
  return { project, documents: [document], cases: [], facility, designReview };
}
test('one source conflict has the same identity in sandbox and graph, linked to both units and cited clause', () => {
  const s = separationFixture(), before = JSON.stringify(s), graph = model.build(s), finding = graph.nodes.find(n => n.issueKind === 'source_conflict');
  assert.ok(finding); assert.equal(finding.findingId, s.facility.separation.entries[0].id); assert.equal(finding.separationId, finding.findingId);
  assert.equal(finding.status, 'review_pending'); assert.equal(finding.color, model.COLORS.review_pending);
  assert.match(finding.detail, /18.5m/); assert.match(finding.detail, /20m/); assert.match(finding.detail, /符合/);
  const linked = graph.links.filter(l => l.source === finding.id).map(l => graph.nodes.find(n => n.id === l.target));
  assert.equal(linked.filter(n => n.kind === 'facility_unit').length, 2);
  assert.equal(linked.filter(n => n.kind === 'standard_reference' && n.status === 'pending').length, 1);
  assert.equal(graph.counts.gapCases, 0); assert.equal(graph.counts.totalCases, 0); assertConnected(graph);
  assert.equal(JSON.stringify(s), before);
});
test('changed source re-evaluates current findings without inventing a safe or closed work status', () => {
  const s = separationFixture(); s.documents[0].segments[2].text = s.documents[0].segments[2].text.replace('18.5', '21');
  s.documents[0].sha256 = 'source-v2';
  s.designReview = buildDesignReview(s.project, s.documents, s.facility);
  const graph = model.build(s);
  assert.equal(graph.nodes.filter(n => n.issueKind === 'source_conflict').length, 0);
  assert.equal(graph.counts.completeCases, 0); assert.equal(graph.counts.gapCases, 0);
});
test('graph cannot attach a conflict to a foreign or stale unit or an unsupported claimed standard', () => {
  const s = separationFixture(); s.designReview.findings[0].citedStandards.push('INVENTED_STANDARD');
  s.facility.units[0].sourceVersion = 'old';
  const graph = model.build(s), finding = graph.nodes.find(n => n.issueKind === 'source_conflict');
  assert.doesNotMatch(JSON.stringify(graph), /INVENTED_STANDARD/);
  const links = graph.links.filter(l => l.source === finding.id && l.label === '涉及装置 · 待核');
  assert.equal(links.length, 1);
});
