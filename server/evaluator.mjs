import { createHash } from 'node:crypto';

export const RULE_VERSION = 'SOP-TRAINING-1.0';
const STATUSES = new Set(['unknown', 'applicable', 'not_applicable']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value.trim() : '';
const validDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Validate supplied values, while permitting incomplete drafts. Missing facts are evaluation findings. */
export function validateCase(data) {
  const errors = [];
  const error = (field, message) => errors.push({ field, message });
  if (!isObject(data)) return { valid: false, errors: [{ field: 'data', message: '工作数据必须是对象。' }] };
  for (const field of ['procedureNumber', 'version', 'effectiveDate', 'procedureDocumentId', 'procedureLocator', 'policyDocumentId', 'policyLocator', 'rosterDocumentId', 'rosterLocator', 'applicabilityNote', 'notes', 'businessStatus']) {
    if (data[field] !== undefined && typeof data[field] !== 'string') error(field, '应为文本。');
  }
  for (const field of ['inUse', 'beforeUseRequired', 'assessmentRequired']) {
    if (data[field] !== undefined && data[field] !== null && typeof data[field] !== 'boolean') error(field, '只能为是、否或未知。');
  }
  if (data.requirementConfirmed !== undefined && typeof data.requirementConfirmed !== 'boolean') error('requirementConfirmed', '确认状态应为布尔值。');
  if (data.applicability !== undefined && !STATUSES.has(data.applicability)) error('applicability', '适用状态无效。');
  if (data.businessStatus !== undefined && !['in_progress', 'closed'].includes(data.businessStatus)) error('businessStatus', '业务状态仅支持进行中或已闭环。');
  if (text(data.effectiveDate) && !validDate(data.effectiveDate)) error('effectiveDate', '请填写有效的 YYYY-MM-DD 日期。');
  if (data.people !== undefined && !Array.isArray(data.people)) error('people', '受影响人员必须是列表。');
  const personIds = new Set();
  if (Array.isArray(data.people)) data.people.forEach((person, index) => {
    const prefix = `people.${index}`;
    if (!isObject(person)) return error(prefix, '人员记录必须是对象。');
    for (const field of ['id', 'name']) if (person[field] !== undefined && typeof person[field] !== 'string') error(`${prefix}.${field}`, '应为文本。');
    const id = text(person.id);
    if (id && personIds.has(id)) error(`${prefix}.id`, '稳定人员编号重复，不能重复计数。');
    if (id) personIds.add(id);
  });
  if (data.training !== undefined && !Array.isArray(data.training)) error('training', '培训记录必须是列表。');
  const trainingIds = new Set();
  if (Array.isArray(data.training)) data.training.forEach((record, index) => {
    const prefix = `training.${index}`;
    if (!isObject(record)) return error(prefix, '培训记录必须是对象。');
    for (const field of ['id', 'personId', 'version', 'date', 'documentId', 'locator']) if (record[field] !== undefined && typeof record[field] !== 'string') error(`${prefix}.${field}`, '应为文本。');
    if (record.passed !== undefined && record.passed !== null && typeof record.passed !== 'boolean') error(`${prefix}.passed`, '考核只能为通过、未通过或未知。');
    if (text(record.date) && !validDate(record.date)) error(`${prefix}.date`, '请填写有效的 YYYY-MM-DD 日期。');
    const id = text(record.id);
    if (id && trainingIds.has(id)) error(`${prefix}.id`, '培训记录编号重复。');
    if (id) trainingIds.add(id);
  });
  if (data.coverage !== undefined && !isObject(data.coverage)) error('coverage', '资料覆盖范围必须是对象。');
  if (isObject(data.coverage)) {
    const coverage = data.coverage;
    if (coverage.status !== undefined && !['unknown', 'partial', 'complete'].includes(coverage.status)) error('coverage.status', '资料覆盖状态无效。');
    for (const field of ['from', 'to', 'note']) if (coverage[field] !== undefined && typeof coverage[field] !== 'string') error(`coverage.${field}`, '应为文本。');
    for (const field of ['from', 'to']) if (text(coverage[field]) && !validDate(coverage[field])) error(`coverage.${field}`, '请填写有效的 YYYY-MM-DD 日期。');
    if (validDate(coverage.from) && validDate(coverage.to) && coverage.from > coverage.to) error('coverage.to', '覆盖结束日不能早于开始日。');
    if (coverage.sourceDocumentIds !== undefined && (!Array.isArray(coverage.sourceDocumentIds) || coverage.sourceDocumentIds.some(id => typeof id !== 'string'))) error('coverage.sourceDocumentIds', '来源文档编号必须是文本列表。');
  }
  return { valid: errors.length === 0, errors };
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Pure evaluation of user-confirmed case facts. No model inference or document authenticity claim. */
export function evaluateCase(data, documents = [], { today, now } = {}) {
  const instant = now instanceof Date ? now : new Date(now ?? Date.now());
  if (Number.isNaN(instant.getTime())) throw new TypeError('now must be a valid date');
  const day = today ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
  if (!validDate(day)) throw new TypeError('today must be YYYY-MM-DD');
  const docs = new Map((Array.isArray(documents) ? documents : []).filter(isObject).map(doc => [doc.id, doc]));
  const findings = [];
  const archiveLinks = [];
  const matchedPeople = [];
  const missingPeople = [];
  const historicalIssues = [];
  const historicalCandidates = [];
  const add = (key, status, title, detail, nextAction, documentIds = []) => findings.push({ key, status, title, detail, nextAction, documentIds: [...new Set(documentIds.filter(id => docs.has(id)))] });
  const referencedIds = new Set([
    data?.policyDocumentId, data?.procedureDocumentId, data?.rosterDocumentId,
    ...(Array.isArray(data?.training) ? data.training.map(record => record?.documentId) : []),
    ...(Array.isArray(data?.coverage?.sourceDocumentIds) ? data.coverage.sourceDocumentIds : []),
  ].filter(id => typeof id === 'string' && id));
  const digest = createHash('sha256').update(stableStringify({ data, documents: [...docs.values()].filter(doc => referencedIds.has(doc.id)).sort((a, b) => String(a.id).localeCompare(String(b.id))).map(doc => ({ id: doc.id, projectId: doc.projectId, sha256: doc.sha256, status: doc.status, partial: doc.partial, segments: doc.segments })), day, rule: RULE_VERSION })).digest('hex');
  const result = (status, label, reason, peopleCount = Array.isArray(data?.people) ? data.people.length : 0) => ({
    ruleVersion: RULE_VERSION, evaluatedAt: instant.toISOString(), status, label, reason,
    missingPeople, matchedPeople, historicalIssues, findings, archiveLinks,
    counts: { people: peopleCount, matched: matchedPeople.length, missing: missingPeople.length },
    scope: `仅校核本工作已人工确认的企业制度及关联材料；评价日 ${day}；资料范围 ${text(data?.coverage?.from) || '待确认'} 至 ${text(data?.coverage?.to) || '待确认'}。材料齐备不等于全部法律合规，记录缺口不证明实际工作未开展。`,
    inputsDigest: digest,
  });
  const validation = validateCase(data);
  if (!validation.valid) {
    validation.errors.forEach(({ field, message }) => add(`invalid:${field}`, 'pending', '输入需要更正', `${field}：${message}`, '更正本项输入后重新校核。'));
    return result('pending', '待核实', '输入格式或编号存在冲突，未执行合规结论计算。');
  }
  const link = (documentId, element, reason) => {
    if (!archiveLinks.some(item => item.documentId === documentId && item.element === element)) archiveLinks.push({ documentId, element, reason });
  };
  const checkAnchor = (documentId, locator) => {
    const doc = docs.get(text(documentId));
    if (!doc) return '所引用原件尚未存在于本工作可访问的文档集合';
    if (data.projectId && doc.projectId !== data.projectId) return '原件不属于本项目';
    if (doc.status !== 'parsed') return '原件尚未解析成功，不能验证证据位置';
    if (!text(locator)) return '尚未填写原件定位';
    if (!Array.isArray(doc.segments) || !doc.segments.some(segment => text(segment.locator) === text(locator) && text(segment.text))) return '原件中不存在该位置或该位置没有可读内容';
    return null;
  };
  const anchorFinding = (key, title, documentId, locator, elements) => {
    const issue = checkAnchor(documentId, locator);
    if (issue) add(key, 'pending', `${title}待核实`, issue, '选择本项目已解析原件中的真实位置并核实内容。', [documentId]);
    else elements.forEach(element => link(documentId, element, `${title}已由用户定位关联；未自动判断真实性`));
    return !issue;
  };
  const policyValid = anchorFinding('policy_evidence', '企业制度依据', data.policyDocumentId, data.policyLocator, ['4.15']);
  if (data.requirementConfirmed !== true) add('requirement_confirmation', 'pending', '制度要求尚未确认', '提取候选或上传原件不代表已确认本次培训义务。', '核对制度原文，确认本工作采用的要求。', [data.policyDocumentId]);
  if (data.applicability === 'not_applicable') {
    if (!text(data.applicabilityNote)) add('applicability_note', 'pending', '不适用理由缺失', '不适用需要明确的对象、范围与依据说明。', '补充不适用理由，保留对应制度位置。', [data.policyDocumentId]);
    if (policyValid && data.requirementConfirmed === true && text(data.applicabilityNote)) {
      add('not_applicable', 'not_applicable', '本项培训关联要求不适用', data.applicabilityNote, '对象、制度或工作范围改变后重新校核。', [data.policyDocumentId]);
      return result('not_applicable', '已确认不适用', '按用户确认的制度依据及范围，本次培训关联检查不适用；不代表其他义务不适用。');
    }
    return result('pending', '待核实', '不适用的依据或说明尚不完整。');
  }
  if (data.applicability !== 'applicable') add('applicability_unknown', 'pending', '本次适用性待确认', '制度内容已确认与该制度是否适用于本次工作是不同事实。', '结合本次变更范围，明确确认适用或提供不适用依据。', [data.policyDocumentId]);
  if (!text(data.procedureNumber) || !text(data.version)) add('procedure_identity', 'pending', '规程编号或版本待确认', '只有名称不能区分规程与版本。', '填写本次规程编号及现行版本。');
  anchorFinding('procedure_evidence', '规程与启用依据', data.procedureDocumentId, data.procedureLocator, ['4.9', '4.15']);
  anchorFinding('roster_evidence', '受影响人员名单', data.rosterDocumentId, data.rosterLocator, ['4.5', '4.15']);
  if (!validDate(data.effectiveDate) || typeof data.inUse !== 'boolean') add('activation', 'pending', '启用事实待确认', '规程启用日期或当前是否投入使用尚未确认。', '核实启用日期以及是否已投入使用。', [data.procedureDocumentId]);
  if (data.inUse === true && validDate(data.effectiveDate) && data.effectiveDate > day) add('activation_conflict', 'pending', '启用时间存在矛盾', '已投入使用，但所填启用日期晚于评价日。', '核对实际启用事实与日期。', [data.procedureDocumentId]);
  if (typeof data.beforeUseRequired !== 'boolean' || typeof data.assessmentRequired !== 'boolean') add('rule_conditions', 'pending', '制度检查条件待确认', '是否要求启用前培训、是否要求考核均须明确；未知不能按否处理。', '依据制度原文确认两项条件。', [data.policyDocumentId]);
  const people = Array.isArray(data.people) ? data.people : [];
  if (!people.length || people.some(person => !text(person.id) || !text(person.name))) add('people_identity', 'pending', '受影响人员范围待确认', '受影响名单为空或缺少稳定编号/姓名，不能只按同名匹配。', '完善受影响名单及企业内部稳定人员编号。', [data.rosterDocumentId]);
  const coverage = data.coverage || {};
  const sources = Array.isArray(coverage.sourceDocumentIds) ? [...new Set(coverage.sourceDocumentIds.filter(id => text(id)))] : [];
  const coverageSourceIssue = sources.some(id => {
    const doc = docs.get(id);
    return !doc || (data.projectId && doc.projectId !== data.projectId) || doc.status !== 'parsed' || doc.partial === true || !Array.isArray(doc.segments) || !doc.segments.some(segment => text(segment.locator) && text(segment.text));
  });
  if (coverage.status !== 'complete' || !validDate(coverage.from) || !validDate(coverage.to) || !text(coverage.note) || !sources.length || coverageSourceIssue) {
    add('coverage', 'pending', '台账覆盖范围待核实', '完整范围必须有开始/结束日期、已解析来源原件和范围说明；上传若干材料不证明已收齐。', '补充对应场所、规程、人员与期间的完整台账来源及说明。', sources);
  } else {
    sources.forEach(id => link(id, '4.5', '本次人工确认的培训台账覆盖来源'));
    if (coverage.to > day) add('coverage_future', 'pending', '不能确认未来期间资料完整', '覆盖结束日在评价日以后。', '按已经发生并实际掌握的期间填写覆盖范围。', sources);
    if (data.inUse === true && validDate(data.effectiveDate) && (coverage.from > data.effectiveDate || coverage.to < data.effectiveDate)) add('coverage_activation', 'pending', '覆盖范围未包含启用时点', '不能用启用之后或之前的一段台账确认启用时的证据缺口。', '补充包含启用日的对应台账范围。', sources);
  }
  const records = Array.isArray(data.training) ? data.training : [];
  // Invalid references and incomplete rows are uncertainty, not proof that a training did not happen.
  for (const record of records) {
    const issue = checkAnchor(record.documentId, record.locator);
    if (!text(record.id) || !text(record.personId) || !text(record.version) || !validDate(record.date) || issue) add(`training_input:${text(record.id) || records.indexOf(record)}`, 'pending', '培训证据需核实', issue || '培训编号、人员编号、版本或实际培训日期不完整。', '补齐记录字段并选择真实原件位置。', [record.documentId]);
    if (validDate(record.date) && record.date > day) add(`training_future:${record.id}`, 'pending', '培训日期尚未发生', '未来日期的记录不能算作已经完成的培训。', '核对实际实施日期；计划与实施记录分开。', [record.documentId]);
    if (!issue && text(record.id) && validDate(record.date)) {
      link(record.documentId, '4.5', '培训记录原件定位关联');
      link(record.documentId, '4.15', '本次规程变更的关联培训证据');
    }
  }
  for (const person of people) {
    const own = records.filter(record => text(record.personId) === text(person.id) && text(person.id));
    const versioned = own.filter(record => text(record.version) === text(data.version) && text(data.version));
    const supported = versioned.filter(record => text(record.id) && validDate(record.date) && record.date <= day && !checkAnchor(record.documentId, record.locator));
    const qualified = supported.filter(record => data.assessmentRequired === false || record.passed === true);
    const chosen = qualified.slice().sort((a, b) => a.date.localeCompare(b.date) || text(a.id).localeCompare(text(b.id)))[0];
    if (chosen) {
      const late = data.beforeUseRequired === true && validDate(data.effectiveDate) && chosen.date > data.effectiveDate;
      matchedPeople.push({ id: person.id, name: person.name, trainingId: chosen.id, late });
      if (validDate(coverage.from) && validDate(coverage.to) && (chosen.date < coverage.from || chosen.date > coverage.to)) add(`record_outside_coverage:${person.id}`, 'pending', '关联培训超出已确认范围', `${person.name}（${person.id}）培训日 ${chosen.date} 不在声明的台账覆盖期间。`, '核实并扩展完整台账覆盖范围。', [chosen.documentId]);
      if (data.beforeUseRequired === true && chosen.date === data.effectiveDate) add(`same_day:${person.id}`, 'pending', '同日培训与启用先后待核实', `${person.name}（${person.id}）的培训与启用同一天，仅有日期不能证明培训先于启用。`, '核实精确时刻；当前日期级校核不能确认先后。', [chosen.documentId, data.procedureDocumentId]);
      if (late && data.inUse === true) historicalCandidates.push(`${person.name}（${person.id}）已匹配 ${chosen.date} 的培训记录，晚于 ${data.effectiveDate} 启用日；当前材料补齐不消除原启用前要求的历史问题。`);
    } else {
      let reason = '未匹配到本版本的有效培训记录';
      if (own.length && !versioned.length) reason = `已有记录的版本不匹配 ${data.version}，旧版本不能代替本次变更培训`;
      else if (supported.length && data.assessmentRequired === true) reason = supported.some(record => record.passed === null || record.passed === undefined) ? '考核结果未知，尚不能确认满足制度要求' : '现有考核结果未通过，不满足本次已确认的考核要求';
      else if (versioned.length) reason = '本版本记录的日期或原件位置尚不能有效核实';
      missingPeople.push({ id: person.id || '', name: person.name || '待确认人员', reason });
      if (supported.some(record => data.assessmentRequired === true && (record.passed === null || record.passed === undefined))) add(`assessment_unknown:${person.id}`, 'pending', '考核结果待确认', `${person.name}（${person.id}）考核结论尚未明确。`, '核实考核记录中的真实结果。', supported.map(record => record.documentId));
    }
  }
  if (findings.some(finding => finding.status === 'pending')) {
    if (missingPeople.length) add('unconfirmed_missing', 'pending', '尚有人员证据未匹配', `${missingPeople.length} 人尚未匹配；前提存在未知，暂不能认定记录义务缺口。`, '优先解决上述依据、范围与原件问题。');
    return result('pending', '待核实', '关键依据、事实或覆盖范围仍待核实，未把资料缺失判为实际未培训。');
  }
  historicalIssues.push(...historicalCandidates);
  if (missingPeople.length) {
    const due = data.inUse === true && data.beforeUseRequired === true && data.effectiveDate <= day;
    if (!due) {
      add('training_pending', 'pending', '本版本培训材料待补充', `${missingPeople.length} 人尚无满足要求的关联材料；${data.inUse !== true ? '规程尚未启用' : '未确认启用前完成要求或其他具体期限'}。`, '补充培训材料；需要认定逾期时先核实具体时限。');
      return result('pending', '待补充 / 待核实', '目前缺少匹配材料，但尚不能依据本规则确认已到期的记录义务缺口。');
    }
    add('training_record_gap', 'gap', '本版本培训关联材料存在缺口', `在所声明完整范围内，${missingPeople.length} 名受影响人员未匹配满足要求的记录；这不证明实际培训未开展。`, '核对原始台账并补充真实证据；若确认未开展，应另行处理并保留历史。', sources);
    return result('gap', '培训材料存在缺口', '已确认条件与覆盖范围下存在本版本材料缺口；业务闭环不改变此结果，不能据此断言实际未培训。');
  }
  add('training_records_complete', 'complete', '本次关联材料齐备', `所列 ${people.length} 名人员均匹配本版本记录${data.assessmentRequired ? '及通过考核的信息' : ''}。`, historicalIssues.length ? '查看并处理保留的历史时点问题。' : '制度、人员或资料版本变更后重新校核。', matchedPeople.map(match => records.find(record => record.id === match.trainingId)?.documentId));
  return result('complete', historicalIssues.length ? '当前记录齐备 · 有历史问题' : '本次关联材料齐备', historicalIssues.length ? '当前材料已匹配，但晚于启用的历史问题仍保留，不能视为按时完成。' : '仅本次已确认企业制度及资料范围内的关联检查通过，不代表企业全部法律合规。');
}
