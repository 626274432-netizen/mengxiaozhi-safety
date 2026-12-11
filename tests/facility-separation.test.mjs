import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSeparation } from '../server/facility-separation.mjs';

const header = '项目装置 | 类别 | 方向 | 相邻工厂或设施 | 类别 | 实际距离（m） | 规范距离（m） | 设计符合性 | 设计规范';
function fixture(rows) {
  const doc = { id: 'doc-a', projectId: 'p', status: 'parsed', sha256: 'version-a', name: '测试专篇.docx', segments: [header, ...rows].map((text, i) => ({ locator: `表格1·行${i + 1}`, text })) };
  const state = { projectId: 'p', sourceDocumentId: doc.id, sourceVersion: doc.sha256, units: ['2#罐区', '危废仓库', '1#罐区', '控制室/化验室'].map((name, i) => ({ id: `u${i}`, name, documentId: doc.id, sourceVersion: doc.sha256 })) };
  return { doc, state, run: () => deriveSeparation(state, [doc]) };
}
test('preserves raw evidence and flags conflicting source arithmetic without a legal verdict', () => {
  const f = fixture(['2#罐区 | 甲类 | 西 | 1#罐区 | 甲类 | 15.5 | 7 | 符合 | GB50160旧版', '| | 北 | 危废仓库 | 甲类 | 18.5 | 20 | 符合 | GB50160旧版', '危废仓库 | 甲类 | 南 | 2#罐区 | 甲类 | 18.5 | 20 | 符合 | GB50160旧版']);
  const before = structuredClone(f.state), result = f.run();
  assert.equal(result.entries.length, 2); assert.equal(result.attentionCount, 1);
  const conflict = result.entries.find(e => e.problems.length);
  assert.equal(conflict.evidence.length, 2); assert.equal(conflict.evidence[0].sourceLocator, '表格1·行2');
  assert.equal(conflict.evidence[0].inheritedName, true); assert.equal(conflict.evidence[0].header.text, header);
  assert.equal(conflict.label, '18.5 m'); assert.equal(conflict.physicalStatus, 'unverified'); assert.equal(conflict.currentStandardStatus, 'unverified');
  assert.deepEqual(f.state, before);
});
test('does not convert inequalities, formulae, ranges, or missing values into exact metres', () => {
  for (const distance of ['≥20', '20～30', '1.5D', '——']) {
    const f = fixture([`2#罐区 | 甲类 | 北 | 危废仓库 | 甲类 | ${distance} | 20 | 符合 | 旧规范`]);
    const e = f.run().entries[0]; assert.equal(e.evidence[0].distance, null); assert.deepEqual(e.problems, []);
  }
  const f = fixture(['2#罐区 | 甲类 | 北 | 危废仓库 | 甲类 | 0 | 0 | 符合 | 防火墙条件']);
  assert.equal(f.run().entries[0].evidence[0].distance, 0);
});
test('does not fuzzy match reserved units, ambiguous unit names, or other source versions', () => {
  const f = fixture(['2#罐区 | 甲类 | 西 | 1#罐区（预留） | 甲类 | 10 | 7 | 符合 | 旧规范']);
  assert.equal(f.run().mappedCount, 0);
  f.doc.segments[1].text = '2#罐区 | 甲类 | 西 | 1#罐区 | 甲类 | 10 | 7 | 符合 | 旧规范';
  f.state.units.push({ ...f.state.units[2], id: 'duplicate' }); assert.equal(f.run().mappedCount, 0);
  f.state.units.pop(); f.state.units[2].sourceVersion = 'old'; assert.equal(f.run().mappedCount, 0);
});
test('rejects cross-project, changed-source and unparsed document evidence', () => {
  const f = fixture(['2#罐区 | 甲类 | 西 | 1#罐区 | 甲类 | 10 | 7 | 符合 | 旧规范']);
  f.doc.projectId = 'other'; assert.equal(f.run().entries.length, 0);
  f.doc.projectId = 'p'; f.doc.sha256 = 'new'; assert.equal(f.run().status, 'source_changed'); assert.equal(f.run().entries.length, 0);
  f.doc.sha256 = 'version-a'; f.doc.status = 'parse_failed'; assert.equal(f.run().entries.length, 0);
});
test('never carries merged context across a table, malformed row, skipped row or paragraph', () => {
  for (const interruption of [{ locator: '表格2·行2', text: '| | 北 | 危废仓库 | 甲类 | 18.5 | 20 | 符合 | 旧规范' }, { locator: '表格1·行4', text: '| | 北 | 危废仓库 | 甲类 | 18.5 | 20 | 符合 | 旧规范' }, { locator: '段落1', text: '说明' }, { locator: '表格1·行3', text: '少列 | 18.5' }]) {
    const f = fixture(['2#罐区 | 甲类 | 西 | 1#罐区 | 甲类 | 15.5 | 7 | 符合 | 旧规范']);
    f.doc.segments.push(interruption, { locator: '表格1·行4', text: '| | 北 | 危废仓库 | 甲类 | 18.5 | 20 | 符合 | 旧规范' });
    assert.equal(f.run().entries.length, 1);
  }
});
test('retains conflicting requirements in both directions and permits slash-order matching only', () => {
  const f = fixture(['2#罐区 | 甲类 | 北 | 化验室/控制室 | 丁类 | 30 | 12 | 符合 | 条款A', '化验室/控制室 | 丁类 | 南 | 2#罐区 | 甲类 | 30 | 15 | 符合 | 条款B']);
  const e = f.run().entries[0]; assert.equal(e.mapped, true); assert.equal(e.evidence.length, 2); assert.match(e.problems[0], /规范值不一致/);
});
test('wall distances in different directions are separate objects, not contradictory duplicates', () => {
  const f = fixture(['2#罐区 | 甲类 | 东 | 围墙 | - | 15.2 | 5 | 符合 | 条款A', '| | 南 | 围墙 | - | 22 | 5 | 符合 | 条款A']);
  assert.equal(f.run().entries.length, 2); assert.equal(f.run().attentionCount, 0);
});
