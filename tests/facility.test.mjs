import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyFacility, extractFacilityCandidates, validateFacilityInput, deriveFacility, schematicPosition } from '../server/facility.mjs';

function fixture() {
  const projectId = 'project-a';
  const document = { id: 'design-a', projectId, sha256: 'sha-original', status: 'parsed', segments: [
    { locator: '第1行', text: '本项目新建甲醇生产车间1座，建设甲醇罐区，设置消防泵房；配套建设污水处理站和办公楼。' },
    { locator: '第2行', text: '新建乙醇罐区，规模2×5000m³。' },
    { locator: '第3行', text: '本项目不设置危险品仓库；不得进入其他生产车间。' },
  ] };
  const cases = [{ id: 'case-a', projectId, title: '合成测试工作', evaluation: { status: 'pending', evaluatedAt: '2026-10-19T03:00:00Z', historicalIssues: [] } }];
  const candidate = extractFacilityCandidates(document).candidates[0];
  return { projectId, document, documents: [document], cases, input: { expectedRevision: 0, sourceDocumentId: document.id, units: [{ ...candidate, confirmed: true, caseIds: ['case-a'] }] } };
}

test('empty facility records unknown live state without invented physical indicators', () => {
  const facility = deriveFacility(emptyFacility('project-a'), []);
  assert.equal(facility.revision, 0); assert.equal(facility.updatedAt, null);
  assert.deepEqual(facility.units, []); assert.equal(facility.physicalState, 'not_connected');
  assert.equal(facility.derived.updatedAt, null);
  for (const field of ['riskScore', 'peopleCount', 'realTimeLocation', 'majorHazardLevel']) assert.equal(Object.hasOwn(facility, field), false);
});

test('literal extraction preserves original positions and proposes unconfirmed named units by kind', () => {
  const f = fixture(), result = extractFacilityCandidates(f.document);
  assert.deepEqual(result.candidates.map(unit => unit.name), ['甲醇生产车间', '甲醇罐区', '消防泵房', '污水处理站', '办公楼', '乙醇罐区']);
  assert.deepEqual(result.candidates.map(unit => unit.kind), ['生产', '储存', '公辅', '环保', '办公', '储存']);
  for (const unit of result.candidates) {
    assert.equal(unit.confirmed, false); assert.deepEqual(unit.caseIds, []);
    assert.equal(unit.documentId, f.document.id);
    assert.ok(f.document.segments.find(segment => segment.locator === unit.locator).text.includes(unit.excerpt));
    assert.ok(unit.x >= 0 && unit.x <= 100 && unit.y >= 0 && unit.y <= 100);
  }
  assert.ok(result.notice.includes('不是实际平面位置'));
});

test('capacity stays literal and does not sum volume or assign one capacity to several units', () => {
  const result = extractFacilityCandidates(fixture().document);
  assert.equal(result.candidates.find(unit => unit.name === '乙醇罐区').capacity, '新建乙醇罐区，规模2×5000m³');
  assert.equal(result.candidates.find(unit => unit.name === '甲醇生产车间').capacity, '');
  assert.equal(JSON.stringify(result).includes('10000'), false);
  assert.ok(result.candidates.every(unit => !Object.hasOwn(unit, 'majorHazardLevel')));
});

test('negated construction and generic operating instructions do not become units', () => {
  const document = { ...fixture().document, segments: [{ locator: 'p1', text: '不设置危险品仓库。不得进入生产车间。罐区应定期检查。' }] };
  assert.deepEqual(extractFacilityCandidates(document).candidates, []);
});

test('ordinary Han prefixes in numbered construction descriptions are preserved verbatim', () => {
  const document = { ...fixture().document, segments: [
    { locator: '第2行', text: '2. 建设原料罐区，设置2座储罐，设计容积100立方米。' },
    { locator: '第6行', text: '6. 新建辅助仓库，建筑面积300平方米。' },
  ] };
  const candidates = extractFacilityCandidates(document).candidates;
  assert.deepEqual(candidates.map(unit => unit.name), ['原料罐区', '辅助仓库']);
  assert.deepEqual(candidates.map(unit => unit.locator), ['第2行', '第6行']);
  assert.ok(candidates.every(unit => unit.confirmed === false && unit.kind === '储存'));
  assert.equal(candidates[0].capacity, document.segments[0].text.slice(0, -1));
});

test('a proper-name initial conjunction is retained while adjacent construction units stay separate', () => {
  const document = { ...fixture().document, segments: [{ locator: 'p1', text: '新建和兴生产车间；配套建设污水处理站和办公楼。' }] };
  assert.deepEqual(extractFacilityCandidates(document).candidates.map(unit => unit.name), ['和兴生产车间', '污水处理站', '办公楼']);
});

test('ordinary Han negative mentions stay excluded without suppressing a later affirmative unit', () => {
  const document = { ...fixture().document, segments: [{ locator: 'p1', text: '1. 本项目不设置原料罐区；2. 不建设辅助仓库；3. 未设置成品仓库；4. 拆除旧生产车间；5. 不设储罐区，建设原料仓库。' }] };
  assert.deepEqual(extractFacilityCandidates(document).candidates.map(unit => unit.name), ['原料仓库']);
});

test('partial extraction warns about coverage and failed parsing cannot produce candidates', () => {
  const f = fixture(); f.document.partial = true;
  assert.ok(extractFacilityCandidates(f.document).warnings.some(warning => warning.includes('不代表全部')));
  f.document.status = 'parse_failed';
  assert.throws(() => extractFacilityCandidates(f.document), error => error.code === 'FACILITY_SOURCE_NOT_PARSED');
});

test('repeat extraction is deterministic, excludes already registered units and never mutates confirmation', () => {
  const f = fixture(), initial = extractFacilityCandidates(f.document);
  assert.deepEqual(extractFacilityCandidates(f.document), initial);
  const state = { ...emptyFacility(f.projectId), revision: 4, units: [{ ...initial.candidates[0], confirmed: true, notes: '人工核实备注' }] }, before = structuredClone(state);
  const again = extractFacilityCandidates(f.document, state);
  assert.ok(again.alreadyRegisteredIds.includes(state.units[0].id));
  assert.equal(again.candidates.some(unit => unit.id === state.units[0].id), false);
  assert.equal(again.baseRevision, 4); assert.deepEqual(state, before);
});

test('same named mentions consolidate with an explicit review warning', () => {
  const f = fixture(); f.document.segments.push({ locator: '第4行', text: '设置甲醇罐区。' });
  const result = extractFacilityCandidates(f.document);
  assert.equal(result.candidates.filter(unit => unit.name === '甲醇罐区').length, 1);
  assert.ok(result.warnings.some(warning => warning.includes('重复名称')));
});

test('save validation preserves literal evidence and strips client-authored derived or live state', () => {
  const f = fixture(); f.input.units[0].derived = { status: 'safe' }; f.input.units[0].riskScore = 0;
  const saved = validateFacilityInput(f.input, f);
  assert.equal(saved.sourceVersion, 'sha-original'); assert.equal(saved.units[0].confirmed, true);
  assert.equal(Object.hasOwn(saved.units[0], 'derived'), false); assert.equal(Object.hasOwn(saved.units[0], 'riskScore'), false);
  delete f.input.units[0].x; delete f.input.units[0].y;
  assert.deepEqual({ x: validateFacilityInput(f.input, f).units[0].x, y: validateFacilityInput(f.input, f).units[0].y }, { x: 50, y: 50 });
});

test('foreign source, foreign cases, missing documents and invented locator fail validation', () => {
  for (const edit of [
    f => { f.input.sourceDocumentId = 'foreign'; },
    f => { f.input.units[0].documentId = 'foreign'; },
    f => { f.input.units[0].caseIds = ['foreign-case']; },
    f => { f.input.units[0].locator = '第999行'; },
    f => { f.documents[0].projectId = 'project-b'; },
  ]) { const f = fixture(); edit(f); assert.throws(() => validateFacilityInput(f.input, f), error => error.status === 422); }
});

test('invented capacity or excerpt cannot be saved as source text, while notes may hold manual explanations', () => {
  for (const field of ['capacity', 'raw', 'excerpt']) {
    const f = fixture(); f.input.units[0][field] = '不存在的10万吨设备';
    assert.throws(() => validateFacilityInput(f.input, f), error => error.code === 'INVALID_FACILITY_EXCERPT');
  }
  const f = fixture(); f.input.units[0].notes = '人工核实说明，未宣称来自原文。';
  assert.equal(validateFacilityInput(f.input, f).units[0].notes, f.input.units[0].notes);
});

test('duplicate unit IDs, invalid confirmation, unknown kind and invalid schematic coordinates are rejected', () => {
  for (const edit of [f => { f.input.units.push(structuredClone(f.input.units[0])); }, f => { f.input.units[0].confirmed = 'yes'; }, f => { f.input.units[0].kind = '危险源等级'; }, f => { f.input.units[0].x = -1; }, f => { f.input.units[0].y = Infinity; }]) {
    const f = fixture(); edit(f); assert.throws(() => validateFacilityInput(f.input, f), error => error.status === 422);
  }
});

test('derived status uses only actual linked work, never treats an unlinked confirmed unit as safe', () => {
  const f = fixture(), saved = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f), revision: 1, updatedAt: '2026-10-19T01:00:00Z' };
  let view = deriveFacility(saved, f.cases, f.documents);
  assert.equal(view.units[0].derived.status, 'pending'); assert.equal(view.derived.linkedCases, 1);
  assert.equal(view.derived.updatedAt, '2026-10-19T03:00:00Z');
  saved.units[0].caseIds = [];
  view = deriveFacility(saved, f.cases, f.documents);
  assert.equal(view.units[0].derived.status, 'unlinked'); assert.equal(view.units[0].derived.physicalState, 'not_connected');
});

test('case completion with retained historical issues remains a historical warning', () => {
  const f = fixture(); f.cases[0].evaluation = { status: 'complete', evaluatedAt: '2026-10-19T03:00:00Z', historicalIssues: ['培训晚于启用'] };
  const view = deriveFacility({ ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) }, f.cases, f.documents);
  assert.equal(view.units[0].derived.status, 'historical');
  assert.equal(view.units[0].derived.completeCases, 1); assert.equal(view.units[0].derived.historicalCases, 1);
});

test('candidate confirmation is independent of linked-case status and unknown evaluation stays pending', () => {
  const f = fixture(); f.input.units[0].confirmed = false; f.cases[0].evaluation.status = 'gap';
  let state = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) };
  assert.equal(deriveFacility(state, f.cases, f.documents).units[0].derived.status, 'candidate');
  state.units[0].confirmed = true; f.cases[0].evaluation.status = 'unrecognized';
  assert.equal(deriveFacility(state, f.cases, f.documents).units[0].derived.status, 'pending');
});

test('reparsed evidence losing its original locator becomes pending without deleting saved registration', () => {
  const f = fixture(), state = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) }, before = structuredClone(state);
  f.cases[0].evaluation.status = 'complete'; f.documents[0].segments = [];
  const view = deriveFacility(state, f.cases, f.documents);
  assert.equal(view.units[0].derived.status, 'pending'); assert.equal(view.units[0].derived.evidenceStatus, 'needs_verification');
  assert.deepEqual(state, before);
});

test('same locator with changed text or a changed original hash cannot keep construction evidence verified', () => {
  for (const mutate of [
    f => { f.documents[0].segments[0].text = '同一位置已经换成另一段建设资料。'; },
    f => { f.documents[0].sha256 = 'different-original-hash'; },
  ]) {
    const f = fixture(), state = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) }, before = structuredClone(state);
    f.cases[0].evaluation.status = 'complete'; mutate(f);
    const view = deriveFacility(state, f.cases, f.documents);
    assert.equal(view.units[0].derived.status, 'pending');
    assert.equal(view.units[0].derived.evidenceStatus, 'needs_verification');
    assert.deepEqual(state, before);
  }
});

test('each saved evidence fragment is rechecked even when the original locator and hash remain present', () => {
  for (const field of ['raw', 'excerpt', 'capacity']) {
    const f = fixture(), state = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) };
    state.units[0][field] = '已登记但当前提取不再包含的原文'; f.cases[0].evaluation.status = 'complete';
    assert.equal(deriveFacility(state, f.cases, f.documents).units[0].derived.evidenceStatus, 'needs_verification');
  }
});

test('foreign project cases never contribute to dynamic status', () => {
  const f = fixture(), state = { ...emptyFacility(f.projectId), ...validateFacilityInput(f.input, f) };
  f.cases[0].projectId = 'project-b'; f.cases[0].evaluation.status = 'gap';
  const view = deriveFacility(state, f.cases, f.documents);
  assert.equal(view.units[0].derived.caseCount, 0); assert.equal(view.units[0].derived.gapCases, 0);
});

test('schematic positions are bounded and reproducible rather than random geographic locations', () => {
  for (const count of [1, 2, 15, 100]) for (let index = 0; index < count; index++) {
    const position = schematicPosition(index, count);
    assert.deepEqual(position, schematicPosition(index, count));
    assert.ok(position.x >= 0 && position.x <= 100 && position.y >= 0 && position.y <= 100);
  }
});

test('construction schedule takes priority over standards, future phase mentions and duplicate prose', () => {
  const document = { ...fixture().document, segments: [
    { locator: '段落1', text: '本项目建设其他生产装置，二期预留未来车间。' },
    { locator: '段落2', text: '建设项目引用《生产装置设计规范》，包括储存区规范。' },
    { locator: '段落3', text: '表2.5 本项目建构筑物一览表' },
    { locator: '表格4·行1', text: '序号 | 名称 | 占地面积\n（m2） | 备注' },
    { locator: '表格4·行2', text: '1 | 化验室/控制室 | 200 | 新建' },
    { locator: '表格4·行3', text: '2 | 1#甲类仓库 | 300 | 预留仓库，新建' },
    { locator: '表格4·行4', text: '3 | 事故池 | 500 | 新建' },
    { locator: '表格4·行5', text: '4 | 已撤消车间 | 100 | 取消建设' },
    { locator: '段落4', text: '表2.6 二期建构筑物一览表' },
    { locator: '表格5·行1', text: '序号 | 名称 | 占地面积 | 备注' },
    { locator: '表格5·行2', text: '1 | 未来车间 | 100 | 二期' },
  ] };
  const result = extractFacilityCandidates(document);
  assert.equal(result.method, 'local_construction_schedule_v2');
  assert.deepEqual(result.candidates.map(unit => unit.name), ['化验室/控制室', '1#甲类仓库', '事故池']);
  assert.deepEqual(result.candidates.map(unit => unit.kind), ['公辅', '储存', '环保']);
  assert.ok(result.candidates.every(unit => !unit.confirmed && unit.capacity === ''));
  for (const unit of result.candidates) assert.equal(unit.excerpt, document.segments.find(s => s.locator === unit.locator).text);
  const state = {...emptyFacility(document.projectId), revision: 1, units: result.candidates};
  const repeated = extractFacilityCandidates(document, state);
  assert.equal(repeated.candidates.length, 0);
  assert.equal(repeated.alreadyRegisteredIds.length, 3);
});
