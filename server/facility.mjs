import { createHash } from 'node:crypto';
import { deriveSeparation } from './facility-separation.mjs';

export const FACILITY_KINDS = ['生产', '储存', '公辅', '环保', '办公', '其他'];
export const OPERATION_STATUSES = ['planned', 'active', 'finished', 'cancelled'];
export const FACILITY_NOTICE = '建设单元来自上传原件及人工确认。坐标仅为自动示意布局，不是实际平面位置；人员定位、设备实时状态和现场风险接口未接入。';
const text = value => typeof value === 'string' ? value.trim() : '';
const array = value => Array.isArray(value) ? value : [];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const error = (code, message, status = 422) => Object.assign(new Error(message), { code, message, status });
const digest = value => createHash('sha256').update(value).digest('hex');
const ownDocument = (documents, projectId, id) => array(documents).find(doc => doc?.projectId === projectId && doc.id === id);
const realSegment = (doc, locator) => doc?.status === 'parsed' && array(doc.segments).find(segment => text(segment?.locator) === text(locator) && text(segment?.text));
const maxTimestamp = values => values.filter(value => typeof value === 'string' && Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
const savedEvidenceAvailable = (doc, locator, sourceVersion, fragments) => {
  const segment = realSegment(doc, locator);
  return Boolean(segment && text(sourceVersion) && sourceVersion === doc.sha256 && fragments.every(value => !text(value) || segment.text.includes(text(value))));
};
const operationNote = '来自承包商及作业票登记；按作业累计登记作业人次，同人跨票未去重，不是人员定位或现场实测人数。';

function isoBusinessTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

function validateOperations(input, { projectId, documents, units, existing, now }) {
  const unitIds = new Set(units.map(unit => unit.id));
  const prior = new Map(array(existing?.operations).map(operation => [operation.id, operation]));
  if (!Object.hasOwn(input, 'operations')) {
    const preserved = array(existing?.operations);
    if (preserved.some(operation => !unitIds.has(operation.unitId))) throw error('FACILITY_OPERATION_UNIT_IN_USE', '该建设单元仍有关联作业，请先迁移或一并移除作业记录后再删除单元。');
    return structuredClone(preserved);
  }
  if (!Array.isArray(input.operations) || input.operations.length > 500) throw error('INVALID_FACILITY_OPERATIONS', '本地首版每个项目最多登记500条作业记录。');
  const ids = new Set();
  const operations = input.operations.map((operation, index) => {
    if (!object(operation)) throw error('INVALID_FACILITY_OPERATION', '作业记录必须是对象。');
    for (const [field, max] of [['id', 120], ['unitId', 120], ['workName', 180], ['status', 20]]) {
      if (typeof operation[field] !== 'string' || !text(operation[field]) || operation[field].length > max) throw error('INVALID_FACILITY_OPERATION', `第${index + 1}条作业的${field}缺失或无效。`);
    }
    const id = text(operation.id);
    if (ids.has(id)) throw error('DUPLICATE_FACILITY_OPERATION', '作业记录编号重复，未保存。');
    ids.add(id);
    if (!unitIds.has(operation.unitId)) throw error('INVALID_FACILITY_OPERATION_UNIT', '作业必须关联本项目当前登记的建设单元。');
    if (!OPERATION_STATUSES.includes(operation.status)) throw error('INVALID_FACILITY_OPERATION_STATUS', '请选择计划中、登记作业中、已结束或已取消。');
    if (!Number.isSafeInteger(operation.peopleCount) || operation.peopleCount < 1 || operation.peopleCount > 999) throw error('INVALID_FACILITY_OPERATION_PEOPLE', '每条作业登记人数必须是1至999之间的整数。');
    if (!isoBusinessTime(operation.startAt) || !isoBusinessTime(operation.endAt) || Date.parse(operation.startAt) >= Date.parse(operation.endAt)) throw error('INVALID_FACILITY_OPERATION_TIME', '请填写带时区的作业开始、结束时间，且结束时间必须晚于开始时间。');
    for (const [field, max] of [['contractor', 180], ['permitNo', 120], ['permitType', 120], ['sourceDocumentId', 120], ['sourceLocator', 300], ['notes', 2000]]) {
      if (operation[field] !== undefined && (typeof operation[field] !== 'string' || operation[field].length > max)) throw error('INVALID_FACILITY_OPERATION', `第${index + 1}条作业的${field}必须是不超过${max}字的文本。`);
    }
    const sourceDocumentId = text(operation.sourceDocumentId), sourceLocator = text(operation.sourceLocator);
    const previous = prior.get(id);
    if (operation.evidenceReviewed !== undefined && typeof operation.evidenceReviewed !== 'boolean') throw error('INVALID_FACILITY_OPERATION_EVIDENCE', '原件重新核对标记必须明确为是或否。');
    let sourceVersion = '', sourceExcerpt = '';
    if (sourceDocumentId) {
      const doc = ownDocument(documents, projectId, sourceDocumentId);
      if (!doc) throw error('INVALID_FACILITY_OPERATION_EVIDENCE', '作业原件必须属于本项目。');
      const unchangedReference = previous?.sourceDocumentId === sourceDocumentId && previous?.sourceLocator === sourceLocator;
      if (unchangedReference && operation.evidenceReviewed !== true) {
        // A full-register save is not a fresh review of every original. Preserve
        // the trusted old snapshot even if re-extraction lost this locator.
        sourceVersion = previous.sourceVersion || ''; sourceExcerpt = previous.sourceExcerpt || '';
      } else {
        const segment = realSegment(doc, sourceLocator);
        if (!segment) throw error('INVALID_FACILITY_OPERATION_EVIDENCE', '重新核对或新增作业原件时，必须选择已解析原件中的有效原文位置。');
        sourceVersion = doc.sha256 || ''; sourceExcerpt = segment.text.slice(0, 2000);
      }
    } else if (sourceLocator) throw error('INVALID_FACILITY_OPERATION_EVIDENCE', '填写原文位置前请先选择本项目原件；手动登记可同时留空。');
    const clean = { id, unitId: operation.unitId, contractor: text(operation.contractor), workName: text(operation.workName), permitNo: text(operation.permitNo), permitType: text(operation.permitType), peopleCount: operation.peopleCount, startAt: new Date(operation.startAt).toISOString(), endAt: new Date(operation.endAt).toISOString(), status: operation.status, sourceDocumentId, sourceLocator, sourceVersion, sourceExcerpt, notes: text(operation.notes) };
    const changed = !previous || Object.keys(clean).some(key => previous[key] !== clean[key]);
    return { ...clean, recordedAt: previous?.recordedAt || now, updatedAt: changed ? now : previous.updatedAt || now };
  });
  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index];
    if (!operation.permitNo || operation.status === 'cancelled') continue;
    const permit = operation.permitNo.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
    for (const other of operations.slice(0, index)) {
      if (other.status !== 'cancelled' && other.permitNo.normalize('NFKC').replace(/\s+/g, '').toUpperCase() === permit && Date.parse(operation.startAt) < Date.parse(other.endAt) && Date.parse(other.startAt) < Date.parse(operation.endAt)) throw error('DUPLICATE_FACILITY_PERMIT', '同一作业票号在重叠时段只能登记一条作业，请合并承包商与票证记录，避免重复累计人数。');
    }
  }
  return operations;
}

function deriveOperation(operation, projectId, documents, now) {
  const start = Date.parse(operation.startAt), end = Date.parse(operation.endAt), instant = Date.parse(now);
  const validTime = Number.isFinite(start) && Number.isFinite(end) && start < end;
  const timeStatus = !validTime ? 'unknown' : instant < start ? 'future' : instant >= end ? 'expired' : 'within_window';
  const isCurrent = operation.status === 'active' && timeStatus === 'within_window';
  const evidenceStatus = !operation.sourceDocumentId ? 'manual' : savedEvidenceAvailable(ownDocument(documents, projectId, operation.sourceDocumentId), operation.sourceLocator, operation.sourceVersion, [operation.sourceExcerpt]) ? 'available' : 'needs_verification';
  const status = operation.status === 'cancelled' ? 'cancelled' : operation.status === 'finished' ? 'finished' : operation.status === 'active' ? (isCurrent ? 'active' : 'needs_verification') : operation.status === 'planned' && ['future', 'within_window'].includes(timeStatus) ? 'scheduled' : 'needs_verification';
  const label = { active: '登记作业中', scheduled: '计划作业', needs_verification: '作业状态待核对', finished: '登记已结束', cancelled: '登记已取消' }[status];
  return { ...operation, derived: { status, label, isCurrent, recordedWorkPeople: isCurrent ? operation.peopleCount : 0, permitStatus: text(operation.permitNo) ? 'registered' : 'pending', evidenceStatus, timeStatus, note: operationNote } };
}

function activitySummary(operations) {
  return { operationCount: operations.length, activeOperations: operations.filter(operation => operation.derived.isCurrent).length, recordedWorkPeople: operations.reduce((sum, operation) => sum + operation.derived.recordedWorkPeople, 0), contractorOperations: operations.filter(operation => text(operation.contractor)).length, ownOperations: operations.filter(operation => !text(operation.contractor)).length, permitPendingOperations: operations.filter(operation => operation.status !== 'cancelled' && operation.derived.permitStatus === 'pending').length, needsVerificationOperations: operations.filter(operation => operation.derived.status === 'needs_verification' || operation.derived.evidenceStatus === 'needs_verification').length, plannedOperations: operations.filter(operation => operation.status === 'planned').length, finishedOperations: operations.filter(operation => operation.status === 'finished').length, cancelledOperations: operations.filter(operation => operation.status === 'cancelled').length, updatedAt: maxTimestamp(operations.map(operation => operation.updatedAt)), note: operationNote };
}

export function emptyFacility(projectId) {
  return { projectId, revision: 0, sourceDocumentId: '', sourceVersion: '', units: [], operations: [], updatedAt: null, layoutMode: 'schematic', physicalState: 'not_connected' };
}

export function schematicPosition(index, count) {
  const columns = Math.max(1, Math.ceil(Math.sqrt(Math.max(count, 1))));
  const rows = Math.max(1, Math.ceil(Math.max(count, 1) / columns));
  return { x: columns === 1 ? 50 : Math.round(12 + (index % columns) * 76 / (columns - 1)), y: rows === 1 ? 50 : Math.round(15 + Math.floor(index / columns) * 70 / (rows - 1)) };
}

function kindFor(name) {
  if (/污水|废水|废气|环保|危废|固废|废物|事故池/.test(name)) return '环保';
  if (/罐区|储罐|仓库|库房|堆场|储存|储运|料场/.test(name)) return '储存';
  if (/办公|综合楼|宿舍|食堂|餐厅|门卫/.test(name)) return '办公';
  if (/变电|配电|供电|锅炉|空压|制氮|循环水|消防|泵房|中控|控制室|动力|供热|给水|机修/.test(name)) return '公辅';
  if (/生产|装置|车间|反应|合成|精馏|加工/.test(name)) return '生产';
  return '其他';
}

// A construction schedule is a stronger source than scattered mentions in a
// long report (contents, cited standard titles, previous reports or future work).
// Keep combined facility names intact and the source row literal. This detects
// a schedule, not its current operating status or the completeness of a plan.
function constructionSchedule(document, existing) {
  const rows = document.segments, candidates = [], alreadyRegisteredIds = [], seen = new Set();
  let schedules = 0;
  for (let i = 0; i < rows.length; i++) {
    const header = rows[i], table = /^表格(\d+)·(?:第)?行?\d+行?$/.exec(header.locator || '');
    if (!table) continue;
    const cells = header.text.split('|').map(cell => cell.replace(/\s/g, ''));
    const nameIndex = cells.findIndex(cell => /^(?:名称|建构筑物名称|建[筑构]物名称|建筑名称)$/.test(cell));
    const caption = rows.slice(Math.max(0, i - 2), i).map(segment => segment.text).find(value => /(?:建构筑物|建[筑构]物|建[、与]构筑物).{0,8}(?:一览|汇总|明细|清单)/.test(value) && value.length < 180);
    if (nameIndex < 0 || !caption || !cells.some(cell => /面积/.test(cell)) || !cells.some(cell => /序号/.test(cell)) || /二期|远期|不在本次/.test(caption)) continue;
    schedules++;
    for (let j = i + 1; j < rows.length && new RegExp(`^表格${table[1]}·`).test(rows[j].locator); j++) {
      const segment = rows[j], values = segment.text.split('|').map(cell => cell.trim()), name = values[nameIndex];
      if (!name || name.length > 120 || !/^\d+$/.test(values[0]) || /^(?:合计|总计)$/.test(name)) continue;
      if (/不在本次|本次不建|取消建设|已拆除/.test(values.slice(nameIndex + 1).join(' '))) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const registered = array(existing.units).find(unit => unit.documentId === document.id && unit.name === name);
      if (registered) { alreadyRegisteredIds.push(registered.id); continue; }
      const raw = segment.text.slice(0, 2000);
      candidates.push({ id: `unit-${digest(`${document.id}\0${segment.locator}\0${name}`).slice(0, 24)}`, name, kind: kindFor(name), capacity: '', raw, excerpt: raw, documentId: document.id, locator: segment.locator, confirmed: false, caseIds: [], sourceVersion: document.sha256 || '', notes: `来源：${caption}。面积、层数等数值请结合原表表头核对；本记录只确认设计中列示的建设内容，现状与运行状态待补充。` });
      if (candidates.length >= 100) break;
    }
    if (candidates.length >= 100) break;
  }
  return { schedules, candidates, alreadyRegisteredIds };
}

/** Conservative name spotting, not plan reconstruction or major-hazard identification. No persistence. */
export function extractFacilityCandidates(document, existing = emptyFacility(document?.projectId)) {
  if (!document || document.status !== 'parsed' || !array(document.segments).some(segment => text(segment?.locator) && text(segment?.text))) throw error('FACILITY_SOURCE_NOT_PARSED', '请先完成建设资料的文本提取，再识别候选建设单元。');
  const warnings = [];
  if (document.partial) warnings.push('此原件仅部分提取，候选不代表全部建设内容。请核对解析提示，并结合原件补充图纸或未提取内容。');
  const schedule = constructionSchedule(document, existing);
  if (schedule.schedules && (schedule.candidates.length || schedule.alreadyRegisteredIds.length)) {
    schedule.candidates.forEach((unit, index) => Object.assign(unit, schematicPosition(index, schedule.candidates.length)));
    warnings.push('优先取自建构筑物一览表，保留联合名称；请结合本期范围、预留说明和总平面图核对。登记不代表已建成或在运行。');
    if (schedule.candidates.length >= 100) warnings.push('本次候选达到100项上限，请分范围核实建设内容。');
    return { candidates: schedule.candidates, sourceDocumentId: document.id, sourceVersion: document.sha256 || '', baseRevision: existing.revision || 0, alreadyRegisteredIds: [...new Set(schedule.alreadyRegisteredIds)], warnings, notice: FACILITY_NOTICE, method: 'local_construction_schedule_v2' };
  }
  const suffix = '(?:污水处理站|废水处理站|废气处理装置|危险废物暂存库|危废暂存库|变配电室|变电所|配电室|配电站|消防泵房|循环水站|空压站|制氮站|锅炉房|供热站|中控室|控制室|办公楼|综合楼|生产装置|生产车间|储罐区|储存区|罐区|仓库|库房|堆场|料场|装置|车间|泵房|厂房|宿舍|食堂)';
  // Match all ordinary Han prefixes and stop at the first unit suffix, so adjacent
  // names such as “污水处理站和办公楼” remain separate literal candidates.
  const namePattern = new RegExp(`(?:[A-Za-z0-9\\u4e00-\\u9fff#＃][A-Za-z0-9\\u4e00-\\u9fff#＃（）()·-]{0,27}?)?${suffix}`, 'g');
  const positive = /新建|扩建|改建|拟建|建设|建有|设有|设置|包括|包含|组成|主要建构筑|建筑物|构筑物|工程内容|单元名称|装置名称/;
  const seen = new Set(), candidates = [], alreadyRegisteredIds = [];
  let repeated = 0;
  for (const segment of document.segments) {
    if (!text(segment?.locator) || !text(segment?.text)) continue;
    const original = segment.text;
    const clauses = original.split(/[。；;\n]/).map(clause => clause.trim()).filter(Boolean);
    for (const clause of clauses) {
      const tableOrList = /\||\t/.test(clause) || /^\s*(?:\d+[.、．)）]|[一二三四五六七八九十]+[、.])/.test(clause);
      if (!positive.test(clause) && !tableOrList) continue;
      const mentions = [...clause.matchAll(namePattern)];
      for (const [mentionIndex, match] of mentions.entries()) {
        const previous = mentions[mentionIndex - 1];
        let name = match[0];
        if (previous && previous.index + previous[0].length === match.index) name = name.replace(/^(?:\d+座)?(?:以及|及|和)/, '');
        name = name.replace(/^(?:(?:主要建设内容为|建设内容包括|主要包括|主要建设|项目包括|项目建设|本项目|该项目|本工程|拟建设|拟新建|新建|扩建|改建|拟建|建设|建有|设有|设置|包含|包括|组成|分别为|其中|配套))+/, '').replace(/^[\d一二三四五六七八九十]+[、.．)）]+/, '').trim();
        if (!name || name.length < 2 || /^(?:该|本|各|其|上述|有关)/.test(name)) continue;
        const at = (match.index || 0) + match[0].lastIndexOf(name);
        const before = clause.slice(Math.max(0, at - 14), at).split(/[，,]/).at(-1);
        if (/不设|不建|不包括|不包含|不涉及|无需|无须|未建设|未设置|取消|拆除|不得/.test(before + name)) continue;
        // Keep the literal name; every candidate must be findable in its original segment.
        if (!original.includes(name)) continue;
        const kind = kindFor(name), key = `${name}:${kind}`;
        if (seen.has(key)) { repeated++; continue; }
        seen.add(key);
        const id = `unit-${digest(`${document.id}\0${segment.locator}\0${name}`).slice(0, 24)}`;
        const registered = array(existing.units).find(unit => unit.id === id || (unit.documentId === document.id && text(unit.name) === name));
        if (registered) { alreadyRegisteredIds.push(registered.id); continue; }
        const raw = clause.slice(0, 2000);
        const capacity = mentions.length === 1 && /(?:\d|[一二三四五六七八九十])\s*(?:[×xX*]\s*\d+)?\s*(?:万吨|吨|万立方|立方|m[³3]|m²|㎡|座|台|套|间)|年产|设计能力|容积|容量/.test(clause) ? raw : '';
        candidates.push({ id, name, kind, capacity, raw, documentId: document.id, locator: segment.locator, excerpt: raw, confirmed: false, caseIds: [], notes: '', sourceVersion: document.sha256 || '' });
        if (candidates.length >= 100) break;
      }
      if (candidates.length >= 100) break;
    }
    if (candidates.length >= 100) break;
  }
  if (repeated) warnings.push(`同一原件中 ${repeated} 处重复名称已合并为候选，仍需核对是否属于同一实际单元。`);
  if (candidates.length >= 100) warnings.push('本次候选达到100项上限，请分范围核实建设内容。');
  if (!candidates.length && !alreadyRegisteredIds.length) warnings.push('未找到可保守识别的建设单元名称。可人工登记，并选择原件中的真实位置。');
  candidates.forEach((unit, index) => Object.assign(unit, schematicPosition(index, candidates.length)));
  return { candidates, sourceDocumentId: document.id, sourceVersion: document.sha256 || '', baseRevision: existing.revision || 0, alreadyRegisteredIds: [...new Set(alreadyRegisteredIds)], warnings, notice: FACILITY_NOTICE, method: 'local_literal_candidates_v1' };
}

/** Validate references and return only fields allowed for persistence. */
export function validateFacilityInput(input, { projectId, documents, cases, existing, now = new Date().toISOString() } = {}) {
  if (!object(input) || !Array.isArray(input.units)) throw error('INVALID_FACILITY', '请提供建设单元列表。');
  if (input.units.length > 100) throw error('FACILITY_LIMIT', '本地首版每个项目最多登记100个建设单元。');
  if (typeof input.sourceDocumentId !== 'string') throw error('INVALID_FACILITY_SOURCE', '请明确主建设资料原件。');
  const sourceId = text(input.sourceDocumentId);
  const source = ownDocument(documents, projectId, sourceId);
  if (sourceId && (!source || source.status !== 'parsed')) throw error('INVALID_FACILITY_SOURCE', '主建设资料必须是当前项目已解析的原件。');
  if (input.units.length && !sourceId) throw error('INVALID_FACILITY_SOURCE', '登记建设单元前请先选择主建设资料。');
  const ownCases = new Set(array(cases).filter(item => item?.projectId === projectId).map(item => item.id));
  const ids = new Set();
  const units = input.units.map((unit, index) => {
    if (!object(unit)) throw error('INVALID_FACILITY_UNIT', '建设单元必须是对象。');
    for (const [field, max] of [['id', 120], ['name', 120], ['kind', 10], ['documentId', 120], ['locator', 300]]) if (typeof unit[field] !== 'string' || !text(unit[field]) || unit[field].length > max) throw error('INVALID_FACILITY_UNIT', `第${index + 1}项的${field}缺失或无效。`);
    if (ids.has(unit.id)) throw error('DUPLICATE_FACILITY_UNIT', '建设单元编号重复，未保存。');
    ids.add(unit.id);
    if (!FACILITY_KINDS.includes(unit.kind)) throw error('INVALID_FACILITY_KIND', '建设类型只能选择生产、储存、公辅、环保、办公或其他。');
    if (typeof unit.confirmed !== 'boolean') throw error('INVALID_FACILITY_CONFIRMATION', '请明确建设单元是否已经人工核实。');
    const doc = ownDocument(documents, projectId, unit.documentId), segment = realSegment(doc, unit.locator);
    if (!segment) throw error('INVALID_FACILITY_EVIDENCE', '建设单元必须关联本项目已解析原件中有内容的真实位置。');
    for (const [field, max] of [['capacity', 2000], ['raw', 2000], ['excerpt', 2000], ['notes', 2000]]) if (unit[field] !== undefined && (typeof unit[field] !== 'string' || unit[field].length > max)) throw error('INVALID_FACILITY_UNIT', `第${index + 1}项的${field}必须为不超过${max}字的文本。`);
    for (const field of ['capacity', 'raw', 'excerpt']) if (text(unit[field]) && !segment.text.includes(text(unit[field]))) throw error('INVALID_FACILITY_EXCERPT', `第${index + 1}项的${field}与所选原文位置不符。请保留原文描述，人工说明写入备注。`);
    if (!Array.isArray(unit.caseIds) || unit.caseIds.some(id => typeof id !== 'string' || !ownCases.has(id))) throw error('FOREIGN_FACILITY_CASE', '建设单元只能关联当前项目已有工作。');
    const position = schematicPosition(index, input.units.length);
    for (const field of ['x', 'y']) if (unit[field] !== undefined && (typeof unit[field] !== 'number' || !Number.isFinite(unit[field]) || unit[field] < 0 || unit[field] > 100)) throw error('INVALID_FACILITY_POSITION', '示意布局坐标必须在0至100之间，不接受实际位置推断。');
    return { id: unit.id, name: text(unit.name), kind: unit.kind, capacity: text(unit.capacity), raw: text(unit.raw) || segment.text.slice(0, 2000), x: unit.x ?? position.x, y: unit.y ?? position.y, documentId: doc.id, locator: text(unit.locator), excerpt: text(unit.excerpt) || segment.text.slice(0, 2000), confirmed: unit.confirmed, caseIds: [...new Set(unit.caseIds)], notes: text(unit.notes), sourceVersion: doc.sha256 || '' };
  });
  const operations = validateOperations(input, { projectId, documents, units, existing, now });
  return { sourceDocumentId: sourceId, sourceVersion: source?.sha256 || '', units, operations };
}

/** A read-only view of saved units and actual linked work conclusions; no simulated live state. */
export function deriveFacility(state, cases = [], documents, { now = new Date().toISOString() } = {}) {
  const projectId = state.projectId;
  const byCase = new Map(array(cases).filter(item => item?.projectId === projectId).map(item => [item.id, item]));
  const unitIds = new Set(array(state.units).map(unit => unit.id));
  const operations = array(state.operations).filter(operation => unitIds.has(operation.unitId)).map(operation => deriveOperation(operation, projectId, documents, now));
  const units = array(state.units).map(unit => {
    const linked = array(unit.caseIds).map(id => byCase.get(id)).filter(Boolean);
    const gapCases = linked.filter(item => item.evaluation?.status === 'gap').length;
    const pendingCases = linked.filter(item => !['gap', 'complete', 'not_applicable'].includes(item.evaluation?.status)).length;
    const completeCases = linked.filter(item => item.evaluation?.status === 'complete').length;
    const historicalCases = linked.filter(item => array(item.evaluation?.historicalIssues).length > 0).length;
    const notApplicableCases = linked.filter(item => item.evaluation?.status === 'not_applicable').length;
    const evidencePending = Array.isArray(documents) && !savedEvidenceAvailable(ownDocument(documents, projectId, unit.documentId), unit.locator, unit.sourceVersion, [unit.raw, unit.excerpt, unit.capacity]);
    const status = !unit.confirmed ? 'candidate' : gapCases ? 'gap' : historicalCases ? 'historical' : pendingCases || evidencePending ? 'pending' : linked.length ? (completeCases ? 'complete' : 'not_applicable') : 'unlinked';
    const label = { candidate: '建设内容待核实', gap: '关联工作有材料缺口', historical: '关联工作保留历史问题', pending: '关联工作待核实', complete: '所关联工作材料齐备', not_applicable: '所关联检查已确认不适用', unlinked: '尚未关联工作' }[status];
    return { ...unit, caseIds: [...array(unit.caseIds)], activity: activitySummary(operations.filter(operation => operation.unitId === unit.id)), derived: { status, label: evidencePending && status === 'pending' ? '建设资料版本或原文待核实' : label, caseIds: linked.map(item => item.id), caseCount: linked.length, gapCases, pendingCases, completeCases, historicalCases, notApplicableCases, evidenceStatus: evidencePending ? 'needs_verification' : 'available', lastEvaluatedAt: maxTimestamp(linked.map(item => item.evaluation?.evaluatedAt)), physicalState: 'not_connected', note: '仅表示已关联工作的资料核对状态，不代表该单元现场风险、安全状态或实际运行状态。' } };
  });
  const linkedCaseIds = [...new Set(units.flatMap(unit => unit.derived.caseIds))];
  return { ...state, units, operations, separation: deriveSeparation(state, documents), activity: activitySummary(operations), layoutMode: 'schematic', physicalState: 'not_connected', notice: FACILITY_NOTICE, derived: { unitCount: units.length, confirmedUnits: units.filter(unit => unit.confirmed).length, candidateUnits: units.filter(unit => !unit.confirmed).length, linkedCases: linkedCaseIds.length, gapUnits: units.filter(unit => unit.derived.gapCases > 0).length, pendingUnits: units.filter(unit => unit.derived.status === 'pending').length, historicalUnits: units.filter(unit => unit.derived.historicalCases > 0).length, updatedAt: maxTimestamp([state.updatedAt, ...units.map(unit => unit.derived.lastEvaluatedAt)]), physicalState: 'not_connected' } };
}
