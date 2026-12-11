import { deriveSeparation } from './facility-separation.mjs';

// Local, read-only evidence spotting. It does not evaluate legal compliance,
// replace engineering identification, or infer operational completion.
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value : '';
const validSegments = document => list(document?.segments).filter(segment => text(segment?.locator).trim() && text(segment?.text).trim());
const baseBoundary = '本地确定性原文线索复核，不是完整审查、重大危险源定级或法律合规结论。设计、新建、计划、定员和采纳意见不能证明现已建成、正在运行或已履职；无作业记录不等于无作业或零风险。资料“已提供”仅表示收到相应类别，不代表内容充分、现行或已核验。';
const phaseOf = value => value.match(/(?:第)?([一二三四五六七八九十\d]+)期/)?.[1] || '';
const unitName = value => value.replace(/^.*(?:本项目|该项目|本工程|该工程|确定|其中|包括|即[：:]?)/, '').replace(/^(?:的|及|和|与|各)/, '');
const unitPattern = '[A-Za-z0-9#＃\\u4e00-\\u9fff-]{1,24}?(?:储罐区|罐区|储存区)';

function clauses(document) {
  return validSegments(document).flatMap(segment => (segment.text.match(/[^。；;\n]+[。；;]?/g) || []).map(value => ({ documentId: document.id, locator: segment.locator, quote: value.trim() })).filter(item => item.quote));
}
function evidenceOf(items, max = 4) {
  const seen = new Set();
  return items.filter(item => {
    const key = `${item.documentId}\0${item.locator}\0${item.quote}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, max).map(({ documentId, locator, quote }) => ({ documentId, locator, quote }));
}
function gradeObservations(lines) {
  const result = [];
  const pattern = new RegExp(`(${unitPattern})(?:单元|子单元)?(?:已)?构成(?:危险化学品)?([一二三四1-4])级重大危险源`, 'g');
  for (const item of lines) {
    // Requirements and examples are not statements that this facility has a grade.
    if (/例如|举例|假设|若.*构成|如果|当.*构成|应.*构成/.test(item.quote)) continue;
    for (const match of item.quote.matchAll(pattern)) {
      const name = unitName(match[1]);
      if (!name || /不|未|不得|假定/.test(name)) continue;
      result.push({ name, grade: ({ 1: '一', 2: '二', 3: '三', 4: '四' })[match[2]] || match[2], phase: phaseOf(item.quote), evidence: item });
    }
  }
  return result;
}
function gradeDiscrepancies(lines, observations) {
  const aliases = [];
  const pattern = new RegExp(`(${unitPattern})(?:单元)?(?:为|即|又称|也称)(${unitPattern})`, 'g');
  for (const item of lines) for (const match of item.quote.matchAll(pattern)) aliases.push({ a: unitName(match[1]), b: unitName(match[2]), evidence: item });
  const findings = [], used = new Set();
  for (const first of observations) for (const second of observations) {
    if (first.grade === second.grade || (first.phase && second.phase && first.phase !== second.phase)) continue;
    const alias = aliases.find(item => (item.a === first.name && item.b === second.name) || (item.b === first.name && item.a === second.name));
    if (first.name !== second.name && !alias) continue;
    const key = [first.name, second.name].sort().join('|');
    if (used.has(key)) continue;
    used.add(key);
    findings.push({ id: `hazard-grade-${findings.length + 1}`, title: `${first.name}重大危险源等级文字待核对`, detail: `原文对同称或有明确别称关联的罐区分别写为${first.grade}级和${second.grade}级。可能涉及评价与设计范围、阶段或版本差异，不能自动裁定有效等级；需回查两处上下文。`, status: 'pending', evidence: evidenceOf([first.evidence, second.evidence, ...(alias ? [alias.evidence] : [])]), nextAction: '核对现行辨识分级记录、对应评价/设计版本及范围，补充企业或设计方确认依据。' });
  }
  return findings.slice(0, 4);
}
const requestKinds = [
  ['current-layout', '现状或竣工总图与当前阶段确认', 'other', '核实设计单元目前是否建成、预留或启用；“其他企业资料”类别中的文件仍需确认是否包含现状/竣工总图。'],
  ['current-work', '当前作业票及承包商记录', 'permit', '用于登记当前作业、期间、装置和作业人次；没有登记不能证明现场无作业。'],
  ['current-policy', '现行安全管理制度', 'policy', '用于核对企业当前适用的执行依据、版本和要求。'],
  ['people-duty', '人员职责与岗位分工资料', 'roster', '设计劳动定员不能替代实际人员名单、职责和任命资料；人员名单类别仍需核实是否包含职责。'],
  ['training-records', '实际培训记录', 'training', '用于核对人员、培训内容、版本、日期及考核等实际证据；设计培训要求不是培训完成记录。'],
  ['regulatory-files', '当年度政府监管文件', 'regulatory', '用于补充企业所在地和行业收到的监管要求，并核对日期及适用范围。'],
];

/** Rebuild from current in-project segments on every call; never mutate or persist input. */
export function buildDesignReview(project, documents, facility) {
  const projectId = text(project?.id);
  const own = projectId ? list(documents).filter(document => document?.projectId === projectId) : [];
  const sources = own.filter(document => document.kind === 'design' && document.status === 'parsed' && validSegments(document).length);
  const preferred = facility?.projectId === projectId && sources.find(document => document.id === facility.sourceDocumentId);
  const source = preferred || [...sources].sort((a, b) => text(b.createdAt).localeCompare(text(a.createdAt)) || text(a.id).localeCompare(text(b.id)))[0];
  const result = { status: source ? 'available' : 'empty', sourceDocumentId: source?.id || '', sourceName: source?.name || '', sourceVersion: source?.sha256 || '', generatedBy: 'local_evidence_review', facts: [], findings: [], requests: [], archiveLinks: [], boundary: baseBoundary };
  if (!source) { result.boundary += ' 当前项目尚无可读取原文的设计资料；上传成功或同名外项目资料不能替代。'; return result; }
  const lines = clauses(source);
  const addFact = (id, title, value, evidence) => result.facts.push({ id, title, value, evidence: evidenceOf(evidence) });
  const scope = lines.filter(item => /(?:本次|本期)(?:安全设施)?(?:设计)?(?:范围|为|是)|不在本次.*设计范围/.test(item.quote) && /期|设计范围|建设规模/.test(item.quote));
  if (scope.length) addFact('design-scope', '本次设计范围线索', scope.slice(0, 3).map(item => item.quote).join('\n'), scope);
  const stage = lines.filter(item => /本项目|本期|本次|该项目/.test(item.quote) && /拟建|建成后|待.{0,12}试生产|试生产.{0,12}后|本次设计范围|安全设施设计/.test(item.quote));
  if (stage.length) addFact('design-stage', '材料描述的阶段', '原文包含设计或未来实施表述，当前建设/运行状态仍需企业确认。', stage.slice(0, 2));
  const reserved = lines.filter(item => /预留/.test(item.quote) && /罐|仓库|车间|配电|机柜|研发|装置/.test(item.quote));
  if (reserved.length) addFact('reserved-scope', '预留设施线索', '原文存在预留项，须与已建成、已启用设施分开核对。', reserved.slice(0, 3));
  const grades = gradeObservations(lines);
  if (grades.length) addFact('hazard-grade-text', '重大危险源分级原文线索', [...new Set(grades.map(item => `${item.name}：原文${item.grade}级`))].slice(0, 6).join('；') + '。仅转录线索，未确认现行等级。', grades.map(item => item.evidence));
  const process = lines.filter(item => /本项目|本次|该项目/.test(item.quote) && /涉及|采用|属于/.test(item.quote) && /重点监管.{0,12}危险化工工艺|重点监管的危险工艺|危险工艺[（(]|重点监管危化|重点监管.{0,12}危险化学品/.test(item.quote) && !/不涉及|不属于|未涉及/.test(item.quote));
  if (process.length) addFact('process-material-clues', '工艺与物料相关原文线索', '原文涉及的工艺、物料线索，需按实际建设范围及现状进一步核实。', process.slice(0, 3));
  result.findings.push(...gradeDiscrepancies(lines, grades));
  // One deterministic finding feeds the enterprise review, graph and sandbox.
  // Recompute from the chosen original; do not create an invented business case.
  const separation = deriveSeparation({ projectId, sourceDocumentId: source.id, sourceVersion: source.sha256, units: facility?.projectId === projectId ? list(facility.units) : [] }, own);
  for (const entry of separation.entries.filter(item => item.problems.length)) {
    result.findings.push({
      id: entry.id, issueKind: 'source_conflict', ruleId: 'DESIGN-SEPARATION-1.0', status: 'pending',
      title: `${entry.fromName}与${entry.toName}间距原文待核`,
      detail: `${entry.problems.join('；')}。${entry.evidence.map(row => `${row.locator}：专篇间距${row.distanceText}m，原文规范值${row.requirementText}${row.requirement !== null ? 'm' : ''}，原文结论“${row.conclusion}”`).join('；')}。原文引用值未完成现行版本和适用条件核对，不据此作现场不合规结论。`,
      nextAction: '核对总平面图、间距测量基准、引用条款和有效设计变更；补充现场或竣工依据后再确认问题性质。',
      evidence: evidenceOf(entry.evidence.flatMap(row => [
        { documentId: source.id, locator: row.locator, quote: row.raw },
        ...source.segments.filter(segment => segment.locator === row.sourceLocator && row.inheritedName).map(segment => ({ documentId: source.id, locator: segment.locator, quote: segment.text })),
      ])),
      relatedUnitIds: [entry.fromId, entry.toId].filter(Boolean), separationId: entry.id,
      citedStandards: [...new Set(entry.evidence.map(row => row.standard).filter(value => /GB|AQ|HG/.test(value)))],
    });
  }
  if (stage.length || scope.length) result.findings.push({ id: 'current-state-unconfirmed', title: '当前建设与运行状态待确认', detail: '现有设计资料可作为建设信息来源，不能证明设施已竣工、已启用、人员已到岗或政府监控接口已接通。', status: 'pending', evidence: evidenceOf((stage.length ? stage : scope).slice(0, 2)), nextAction: '补充当前阶段说明、现状或竣工总图，逐单元核实预留、建成及启用状态。' });
  result.requests = requestKinds.map(([id, title, kind, reason]) => { const provided = own.some(document => document.kind === kind); return { id, title, reason: `${reason}${provided ? '已收到该类别文件，内容、现行性及充分性仍待核实。' : '本项目尚未提供该类别资料；不据此断言相关工作未开展。'}`, kind, status: provided ? 'provided' : 'pending' }; });
  result.archiveLinks = [
    { documentId: source.id, element: '4.4', reason: '按 AQ/T 3034—2022 第4.4节，将设计资料作为安全生产信息参考归档；不代表信息齐全、现行或已核验。' },
    { documentId: source.id, element: '4.7', reason: '按 AQ/T 3034—2022 第4.7节，将安全设计资料关联至装置安全规划与设计；不代表设计审查通过、已建成或本要素达标。' },
  ];
  if (source.partial || list(source.warnings).some(warning => /不完整|截断|部分提取|仅OCR/.test(text(warning)))) result.boundary += ' 此原件文本提取不完整或含识别限制，本次线索不代表全文；请结合原件核对图内文字、图纸、附属部件及其他未提取内容，确有缺页时再补充。';
  if (sources.length > 1) result.boundary += ' 当前仅复核选中的一份设计资料，未完成多版本比较。';
  result.facts = result.facts.slice(0, 6);
  return result;
}
