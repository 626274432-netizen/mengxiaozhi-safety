import { createHash } from 'node:crypto';

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
// Preserve qualifiers and numbers. Slash order and full-width typography alone
// are harmless normalizations; similar names are deliberately not fuzzy matched.
const nameKey = value => text(value).normalize('NFKC').replace(/\s+/g, '').split('/').sort().join('/');
const metres = value => /^\d+(?:\.\d+)?$/.test(text(value)) ? Number(value) : null;
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const NOTICE = '数值来自专篇间距表，连线仅表示资料关联，不按图量距。原文规范值尚未经现行版本、适用条件及测量基准复核；现场实测、竣工总图待补。';

/** Read-only document evidence, never a physical measurement or a legal verdict. */
export function deriveSeparation(state, documents = []) {
  const result = { status: 'pending', notice: NOTICE, sourceDocumentId: state.sourceDocumentId || '', sourceVersion: '', entries: [], positions: [], notes: [], mappedCount: 0, attentionCount: 0, coverage: '仅识别列名明确的厂内间距表；不代表全部安全距离要求。' };
  const doc = list(documents).find(d => d.projectId === state.projectId && d.id === state.sourceDocumentId);
  if (!doc || doc.status !== 'parsed') return result;
  if (!state.sourceVersion || state.sourceVersion !== doc.sha256) return { ...result, status: 'source_changed', notice: '建设资料版本已变化，请先核对沙盘来源；旧版本间距暂不连线。' };
  result.sourceVersion = doc.sha256;
  const byName = new Map();
  for (const unit of list(state.units)) {
    if (unit.documentId !== doc.id || unit.sourceVersion !== doc.sha256) continue;
    const key = nameKey(unit.name); byName.set(key, [...(byName.get(key) || []), unit.id]);
  }
  const match = name => { const ids = byName.get(nameKey(name)); return ids?.length === 1 ? ids[0] : null; };
  const groups = new Map();
  let table = '', header = null, source = '', sourceLocator = '', direction = '', previousRow = 0;
  for (const segment of list(doc.segments)) {
    const raw = text(segment.text), locator = text(segment.locator), tableMatch = locator.match(/^(表格\d+)·行(\d+)$/);
    if (!tableMatch) {
      header = null; table = ''; source = ''; direction = '';
      if (/厂区|办公区/.test(raw) && /方向|侧依次|侧中部|东北|东南/.test(raw) && raw.length < 1400) {
        if (!result.positions.some(p => p.text === raw)) result.positions.push({ locator, text: raw, documentId: doc.id });
      }
      continue;
    }
    const tableId = tableMatch[1], row = Number(tableMatch[2]);
    if (tableId !== table) { table = tableId; header = null; source = ''; direction = ''; previousRow = 0; }
    const cells = raw.split('|').map(s => s.trim());
    // Only this unambiguous nine-column schema is supported in this first pass.
    // No guessing of compact "distance/requirement" cells or external tables.
    if (cells.length === 9 && cells[0] === '项目装置' && cells[3] === '相邻工厂或设施' && /^实际距离.*m/.test(cells[5]) && /^规范距离.*m/.test(cells[6])) {
      header = { locator, text: raw }; source = ''; direction = ''; previousRow = row; continue;
    }
    if (!header) continue;
    if (/^注[：:]/.test(raw)) { result.notes.push({ locator, text: raw }); header = null; continue; }
    if (cells.length !== 9 || row !== previousRow + 1) { header = null; source = ''; direction = ''; continue; }
    previousRow = row;
    if (cells[0]) { source = cells[0]; sourceLocator = locator; direction = ''; }
    if (cells[2]) direction = cells[2];
    if (!source || !cells[3] || !/^[东西南北]{1,2}$/.test(direction)) continue;
    const target = cells[3];
    // A wall/road/open area on another side is a different measuring object.
    const boundary = /^(围墙|空地|道路|厂界|厂区围墙)$/.test(target);
    const key = boundary ? `${nameKey(source)}|${direction}|${nameKey(target)}` : [nameKey(source), nameKey(target)].sort().join('|');
    if (nameKey(source) === nameKey(target)) continue;
    const evidence = { documentId: doc.id, documentName: doc.name, sourceVersion: doc.sha256, locator, raw, header, sourceLocator,
      fromName: source, toName: target, direction, inheritedName: !cells[0], inheritedDirection: !cells[2],
      distanceText: cells[5], requirementText: cells[6], distance: metres(cells[5]), requirement: metres(cells[6]), conclusion: cells[7], standard: cells[8] };
    if (!groups.has(key)) groups.set(key, { id: `sep-${hash(doc.id + doc.sha256 + key)}`, fromName: source, toName: target, fromId: match(source), toId: match(target), evidence: [] });
    groups.get(key).evidence.push(evidence);
  }
  result.entries = [...groups.values()].map(entry => {
    const problems = [];
    if (entry.evidence.some(e => e.distance !== null && e.requirement !== null && e.distance < e.requirement)) problems.push('原文间距小于同表规范值');
    if (new Set(entry.evidence.filter(e => e.distance !== null).map(e => e.distance)).size > 1) problems.push('同一对设施的原文间距不一致');
    if (new Set(entry.evidence.filter(e => e.requirement !== null).map(e => e.requirement)).size > 1) problems.push('同一对设施的原文规范值不一致');
    const values = [...new Set(entry.evidence.map(e => e.distanceText))];
    return { ...entry, problems, status: problems.length ? 'source_attention' : 'unverified', label: values.length === 1 ? `${values[0]}${metres(values[0]) !== null ? ' m' : ''}` : '数值待核', mapped: Boolean(entry.fromId && entry.toId), physicalStatus: 'unverified', currentStandardStatus: 'unverified' };
  });
  result.mappedCount = result.entries.filter(e => e.mapped).length;
  result.attentionCount = result.entries.filter(e => e.problems.length).length;
  result.positions = result.positions.slice(0, 8);
  result.status = result.entries.length ? 'available' : 'pending';
  return result;
}
