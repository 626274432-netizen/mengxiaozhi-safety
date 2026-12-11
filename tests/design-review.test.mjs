import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesignReview } from '../server/design-review.mjs';

export function fixture() {
  const project = { id: 'project-a' };
  const document = { id: 'design-a', projectId: project.id, kind: 'design', name: '合成设计资料.txt', sha256: 'hash-a', status: 'parsed', createdAt: '2026-10-01T00:00:00Z', segments: [
    { locator: '段落1', text: '本次设计范围为一期产品装置。二期项目不在本次设计范围内。' },
    { locator: '段落2', text: '本项目拟建原料罐区；储罐中2台预留。本项目建成后定员30人。' },
    { locator: '段落3', text: '本项目1#罐区为液化烃罐区。本项目1#罐区单元构成危险化学品三级重大危险源。' },
    { locator: '表格1·第2行', text: '引用前期评价建议：本项目液化烃罐区单元构成危险化学品二级重大危险源。' },
    { locator: '段落4', text: '本项目涉及重点监管的危险化工工艺（合成工艺），仍需核对实际建设范围。' },
  ] };
  return { project, document, facility: { projectId: project.id, sourceDocumentId: document.id, units: [], operations: [] } };
}
function assertLiteral(review, documents) {
  for (const item of [...review.facts, ...review.findings]) for (const evidence of item.evidence) {
    const doc = documents.find(doc => doc.id === evidence.documentId);
    assert.ok(doc?.segments.find(segment => segment.locator === evidence.locator)?.text.includes(evidence.quote), JSON.stringify(evidence));
  }
}
test('design review retains literal scope and reserved evidence without implying operating assets', () => {
  const f = fixture(), result = buildDesignReview(f.project, [f.document], f.facility);
  assert.equal(result.status, 'available'); assert.equal(result.sourceVersion, 'hash-a');
  assert.ok(result.facts.find(fact => fact.id === 'design-scope').value.includes('二期项目不在本次设计范围'));
  assert.ok(result.facts.some(fact => fact.id === 'reserved-scope'));
  assertLiteral(result, [f.document]);
  assert.deepEqual(result.archiveLinks.map(link => link.element), ['4.4', '4.7']);
  assert.match(result.archiveLinks[0].reason, /不代表/);
  assert.match(result.archiveLinks[1].reason, /不代表.*达标/);
});
test('same tank explicit alias exposes a pending grade difference and includes alias evidence', () => {
  const f = fixture(), result = buildDesignReview(f.project, [f.document], f.facility);
  const finding = result.findings.find(item => item.id.startsWith('hazard-grade'));
  assert.equal(finding.status, 'pending'); assert.match(finding.detail, /三级和二级/);
  assert.ok(finding.evidence.some(item => item.quote.includes('1#罐区为液化烃罐区')));
  assertLiteral(result, [f.document]);
});
test('different tank names without an explicit alias do not become a grade contradiction', () => {
  const f = fixture(); f.document.segments = [{ locator: 'p1', text: '本项目1#罐区构成三级重大危险源。本项目2#罐区构成二级重大危险源。' }];
  assert.equal(buildDesignReview(f.project, [f.document], f.facility).findings.length, 0);
});
test('different explicit phases and conditional requirements do not become a tank grade conflict', () => {
  const f = fixture(); f.document.segments = [{ locator: 'p1', text: '一期1#罐区构成三级重大危险源。二期1#罐区构成二级重大危险源。如果液化烃罐区构成二级重大危险源，应当另行核实。' }];
  assert.equal(buildDesignReview(f.project, [f.document], f.facility).findings.length, 0);
});
test('only current project documents can select sources, satisfy requests, or appear in evidence', () => {
  const f = fixture(), foreign = { ...f.document, id: 'foreign', projectId: 'project-b', createdAt: '2026-12-01' };
  let result = buildDesignReview(f.project, [foreign, { id: 'foreign-training', projectId: 'project-b', kind: 'training' }], { ...f.facility, sourceDocumentId: 'foreign' });
  assert.equal(result.status, 'empty'); assert.deepEqual(result.archiveLinks, []);
  result = buildDesignReview(f.project, [f.document, foreign, { projectId: 'project-b', kind: 'training' }], { projectId: 'project-b', sourceDocumentId: 'foreign' });
  assert.equal(result.sourceDocumentId, f.document.id); assert.equal(result.requests.find(item => item.kind === 'training').status, 'pending');
  assertLiteral(result, [f.document]);
});
test('no design kind or failed parsing yields empty even if filenames or text resemble a design', () => {
  const f = fixture();
  for (const edit of [{ kind: 'other' }, { kind: 'environment' }, { status: 'parse_failed' }, { segments: [] }]) assert.equal(buildDesignReview(f.project, [{ ...f.document, ...edit }], f.facility).status, 'empty');
});
test('reparse uses new locators and new quotes and never caches stale evidence', () => {
  const f = fixture(), first = buildDesignReview(f.project, [f.document], f.facility);
  f.document.segments = [{ locator: '重解析·第8行', text: '本次设计范围为三期储运工程。' }];
  const next = buildDesignReview(f.project, [f.document], f.facility);
  assert.ok(first.findings.some(item => item.id.startsWith('hazard-grade'))); assert.ok(!next.findings.some(item => item.id.startsWith('hazard-grade')));
  assert.equal(next.facts[0].evidence[0].locator, '重解析·第8行'); assertLiteral(next, [f.document]);
});
test('provided requests mean category received only, even with unreadable attachment', () => {
  const f = fixture(), result = buildDesignReview(f.project, [f.document, { id: 'training-a', projectId: f.project.id, kind: 'training', status: 'parse_failed' }], f.facility);
  const request = result.requests.find(item => item.kind === 'training');
  assert.equal(request.status, 'provided'); assert.match(request.reason, /充分性仍待核实/); assert.match(result.boundary, /不代表内容充分/);
});
test('empty operations cannot become zero risk or completed training', () => {
  const f = fixture(), result = buildDesignReview(f.project, [f.document], f.facility);
  assert.match(result.boundary, /无作业记录不等于无作业或零风险/);
  assert.equal(result.requests.find(item => item.kind === 'permit').status, 'pending');
  assert.equal(result.requests.find(item => item.kind === 'training').status, 'pending');
  assert.ok(result.findings.every(item => item.status === 'pending'));
  assert.equal(Object.hasOwn(result, 'riskScore'), false);
});
test('partial extraction is explicit and output remains bounded, deterministic and read-only', () => {
  const f = fixture(); f.document.partial = true;
  const before = structuredClone(f);
  const a = buildDesignReview(f.project, [f.document], f.facility), b = buildDesignReview(f.project, [f.document], f.facility);
  assert.match(a.boundary, /提取不完整/); assert.ok(a.facts.length <= 6 && a.findings.length <= 6);
  assert.deepEqual(a, b); assert.deepEqual(f, before); assertLiteral(a, [f.document]);
});
test('source preference is scoped to project and fallback source choice is stable', () => {
  const f = fixture(), newest = { ...f.document, id: 'design-b', sha256: 'hash-b', createdAt: '2026-10-02' };
  assert.equal(buildDesignReview(f.project, [f.document, newest], f.facility).sourceDocumentId, f.document.id);
  assert.equal(buildDesignReview(f.project, [f.document, newest], null).sourceDocumentId, newest.id);
  assert.equal(buildDesignReview({}, [f.document], f.facility).status, 'empty');
});
