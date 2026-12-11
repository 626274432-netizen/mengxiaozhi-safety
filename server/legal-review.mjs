import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value : '';
const clean = value => text(value).normalize('NFKC').replace(/[—–－﹣]/g, '-');
const titleKey = value => clean(value).replace(/[\s《》〈〉「」“”]/g, '').replace(/[（(](?:\d{4}年版|修订|修正)[）)]/g, '');
export const codeKey = value => clean(value).replace(/\s/g, '').toUpperCase().replace(/^(GB|AQ|HG|SH|NB|DL|JT)T(?=\d)/, '$1/T');
const standardPattern = /(?<![A-Z0-9])((?:GBZ?|AQ|HG|SH|NB|DL|JT|JGJ|LD|TSG|DB\s*\d{2,6}|Q\s*\/\s*SH)(?:\s*\/\s*T|T)?)\s*(\d{1,6}(?:\.\d{1,3})?)\s*-\s*(\d{4}|\d{2})(?!\d)/gi;
const currentDate = () => new Date().toISOString().slice(0, 10);
const idFor = value => createHash('sha256').update(value).digest('hex').slice(0, 18);
const evidenceOf = (document, segment) => ({ documentId: document.id, sourceVersion: document.sha256 || '', locator: segment.locator, quote: segment.text });

export function readLegalCatalog() {
  return JSON.parse(readFileSync(new URL('./data/legal-catalog.json', import.meta.url), 'utf8'));
}
export function readSourceLibrary() {
  const library = JSON.parse(readFileSync(new URL('./data/sources.json', import.meta.url), 'utf8'));
  const catalog = readLegalCatalog();
  return { ...library, verifiedCatalog: catalog, reviewMode: 'local_verified_registry', onlineSearchEnabled: false };
}

/** Extract citation candidates only, never promote uploaded text into authoritative law. */
export function extractLegalReferences(project, documents) {
  const references = new Map();
  const own = project?.id ? list(documents).filter(d => d.projectId === project.id && d.status === 'parsed') : [];
  function add(key, value, evidence) {
    let ref = references.get(key);
    if (!ref) { ref = { id: idFor(key), ...value, occurrences: 0, evidence: [] }; references.set(key, ref); }
    ref.occurrences++;
    for (const e of evidence) if (ref.evidence.length < 5 && !ref.evidence.some(x => x.documentId === e.documentId && x.locator === e.locator)) ref.evidence.push(e);
  }
  for (const document of own) {
    const segments = list(document.segments).filter(s => text(s.text).trim() && text(s.locator).trim());
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i], normalized = clean(segment.text);
      const codes = [...normalized.matchAll(standardPattern)];
      const titles = [...normalized.matchAll(/《([^》\n]{2,130})》/g)];
      const previous = segments[i - 1];
      const previousTitle = previous && clean(previous.text).match(/^\s*\d+[、.．]\s*《([^》]{2,130})》\s*$/)?.[1];
      const previousIsTitle = !titles.length && codes.length === 1 && normalized.trim() === codes[0][0].trim() && previousTitle;
      for (const code of codes) {
        const canonical = codeKey(code[0]), family = canonical.replace(/-\d+$/, ''), year = code[3];
        const nearbyTitle = titles.filter(t => t.index < code.index).at(-1)?.[1] || (titles.length === 1 ? titles[0][1] : '') || (previousIsTitle ? previousTitle : '');
        add(`standard:${canonical}`, { kind: 'standard', title: nearbyTitle || canonical, citedVersion: canonical, family, year }, [evidenceOf(document, segment), ...(previousIsTitle ? [evidenceOf(document, previous)] : [])]);
      }
      for (const title of titles) {
        // Numbered title on its own followed by a code belongs to that standard, not a second law.
        const nextCode = segments[i + 1] && [...clean(segments[i + 1].text).matchAll(standardPattern)];
        if (!codes.length && /^\s*\d+[、.．]\s*《[^》]+》\s*$/.test(normalized) && nextCode?.length === 1 && clean(segments[i + 1].text).trim() === nextCode[0][0].trim()) continue;
        if (codes.length || !/法$|条例$|规定$|办法$|通知$|目录|名录|标准|规范|导则|规程|方案|意见|行动|决定/.test(title[1])) continue;
        const after = normalized.slice(title.index + title[0].length).split('《')[0].slice(0, 600);
        const years = [...after.matchAll(/(?:19|20)\d{2}/g)].map(m => m[0]);
        const year = years.sort().at(-1) || '';
        const titleValue = title[1];
        add(`title:${titleKey(titleValue)}:${year}`, { kind: 'document', title: titleValue, citedVersion: year ? `${year}年（引用文字）` : '未标注版本', family: '', year }, [evidenceOf(document, segment)]);
      }
    }
  }
  return [...references.values()];
}
function matchingEntry(ref, entries) {
  if (ref.kind === 'standard') {
    const code = codeKey(ref.citedVersion);
    const exact = entries.find(e => [e.currentCode || e.currentVersion, ...list(e.replacedVersions)].some(v => codeKey(v) === code));
    if (exact) return exact;
    return entries.find(e => [e.family, ...list(e.familyAliases)].some(f => codeKey(f) === ref.family));
  }
  return entries.find(e => [e.title, ...list(e.aliases)].some(t => titleKey(t) === titleKey(ref.title)));
}
function reviewReference(ref, entries, asOf) {
  const entry = matchingEntry(ref, entries);
  const unknown = { ...ref, status: 'unverified', statusLabel: '待官方核验', reason: '已提取引用线索，核验库尚无足够的官方版本证据；不得据此认定现行或失效。', entryId: '', currentVersion: '', officialUrl: '', verifiedOn: '' };
  if (!entry) {
    const byTitle = ref.kind === 'standard' && entries.find(e => [e.title, ...list(e.aliases)].some(t => titleKey(t) === titleKey(ref.title)));
    if (byTitle) return { ...unknown, status: 'citation_conflict', statusLabel: '名称与编号待核对', currentVersion: byTitle.currentVersion, officialUrl: byTitle.officialUrl, verifiedOn: byTitle.verifiedOn, reason: '名称命中已核验条目，但编号未命中其现行版或已证实的历史版。需回查编号、前缀及版本，不自动纠正原文。' };
    return unknown;
  }
  const result = { ...unknown, entryId: entry.id, currentTitle: entry.title, currentVersion: entry.currentVersion, officialUrl: entry.officialUrl, supportingUrls: entry.supportingUrls || [], verifiedOn: entry.verifiedOn, effectiveFrom: entry.effectiveFrom, note: entry.note, verificationDepth: entry.verificationDepth || '官方元数据 / 发布公告', applicationStatus: 'pending' };
  if (!entry.verifiedOn || entry.verifiedOn > asOf || !entry.officialUrl || entry.status === 'unknown') return { ...result, reason: entry.note || unknown.reason };
  if (ref.kind === 'standard') {
    const titleEntry = entries.find(e => [e.title, ...list(e.aliases)].some(t => titleKey(t) === titleKey(ref.title)));
    if (titleEntry && titleEntry.id !== entry.id) return { ...result, status: 'citation_conflict', statusLabel: '名称与编号待核对', reason: '引用名称与编号指向不同登记条目，需回查原件，系统不自动纠正编号。' };
  }
  const age = Math.floor((Date.parse(asOf) - Date.parse(entry.verifiedOn)) / 86400000);
  if (age > 31) return { ...result, status: 'recheck_due', statusLabel: '核验已到期', reason: `官方核验距今 ${age} 天，需要重新检索确认；以下保留上次登记结果。` };
  if (entry.effectiveFrom && entry.effectiveFrom > asOf) return { ...result, status: 'upcoming', statusLabel: '新版待施行', reason: `登记的新版将于 ${entry.effectiveFrom} 施行；当前适用版本与过渡安排仍须核对。` };
  if (entry.status === 'repealed') return { ...result, status: 'repealed', statusLabel: '废止记录待处置', reason: entry.note || '官方登记已废止，需核对替代依据与历史适用时点。' };
  if (!ref.year) return { ...result, status: 'version_missing', statusLabel: '引用版本待补', reason: '已找到对应官方登记，但原文未注明版本，不能推定采用了现行版。' };
  const replaced = list(entry.replacedVersions).some(v => ref.kind === 'standard' ? codeKey(v) === codeKey(ref.citedVersion) : String(v) === ref.year);
  if (replaced && entry.status === 'partial_update') return { ...result, status: 'partial_update', statusLabel: '局部修订 / 衔接待核', reason: entry.note || '版本涉及局部修订或编号调整，应核对修改内容，不能按年份判断整本废止。' };
  if (replaced) return { ...result, status: 'updated', statusLabel: '引用版本已有变化', reason: `引用版本与当前登记不同，建议核对 ${entry.currentVersion}。这不等于判定当年的设计违法，也不直接要求重编设计。` };
  if (entry.status === 'partial_update' && list(entry.amendedVersions).some(v => codeKey(v) === codeKey(ref.citedVersion))) return { ...result, status: 'partial_update', statusLabel: '局部修订 / 衔接待核', reason: entry.note };
  const aligned = ref.kind === 'standard' ? codeKey(entry.currentCode || entry.currentVersion) === codeKey(ref.citedVersion) : String(entry.versionYear) === ref.year;
  if (aligned && entry.status === 'related_update') return { ...result, status: 'related_update', statusLabel: '新国标衔接待核', reason: entry.note };
  if (aligned && entry.status === 'partial_update') return { ...result, status: 'partial_update', statusLabel: '部分条款衔接待核', reason: entry.note || '原编号仍需结合后续通用规范、修改单与部分条款废止清单使用。' };
  if (aligned) return { ...result, status: 'aligned', statusLabel: '引用版本与登记一致', reason: '仅核对版本标识与官方登记相符；仍须核对本企业范围、具体条款、设计时点及运行要求。' };
  return { ...result, reason: '找到了同名或同系列条目，但未证实原引用版本的替代关系，保留待核。' };
}
function conditionFor(title) {
  if (/重大危险源/.test(title)) return ['major_hazard', '需确认是否构成重大危险源及其分级、现行单元范围'];
  if (/特种设备|压力容器/.test(title)) return ['special_equipment', '需核对实际设备是否列入特种设备目录及使用状态'];
  if (/液化烃/.test(title)) return ['liquefied_tank', '需核对液化烃储罐及适用范围'];
  if (/储罐/.test(title)) return ['tank', '需核对储罐物料、压力及实际启用状态'];
  if (/精细化工/.test(title)) return ['fine_chemical', '需核对工艺、产品和精细化工适用范围'];
  if (/特殊作业|特种作业/.test(title)) return ['special_work', '需核对实际作业种类、人员及作业票'];
  if (/消防|建筑|防火|防雷|抗震|采光|照明/.test(title)) return ['construction', '需核对建设阶段、设施范围和设计时点'];
  return ['', '按行业和区域列为候选，具体条款仍需确认适用'];
}
function seedScope(source) {
  const id = source.source_id;
  if (/COAL|GB16423/.test(id)) return ['矿山'];
  if (/CONSTRUCTION|GB55034/.test(id)) return ['建筑施工'];
  if (/JT-T1180/.test(id)) return ['道路运输'];
  if (/CHEM|AQ|GB18218|GB17681|GB45673/.test(id)) return ['危险化学品'];
  return ['*'];
}
function buildBaseline(project, entries, sources, references, designReview, facility) {
  const pool = entries.map(e => ({ ...e, origin: 'verified_catalog' }));
  for (const s of list(sources)) {
    if (pool.some(e => titleKey(e.title) === titleKey(s.title))) continue;
    pool.push({ id: s.source_id, title: s.title, currentVersion: s.version, officialUrl: s.official_url, verifiedOn: s.verified_on, effectiveFrom: s.effective_from, industries: seedScope(s), region: /ORDOS/.test(s.source_id) ? '鄂尔多斯市' : /NMG/.test(s.source_id) ? '内蒙古自治区' : '', note: s.status_note, status: 'seed', origin: 'source_seed' });
  }
  const regionCities = ['呼和浩特市','包头市','呼伦贝尔市','兴安盟','通辽市','赤峰市','锡林郭勒盟','乌兰察布市','鄂尔多斯市','巴彦淖尔市','乌海市','阿拉善盟'];
  const included = [], excluded = [];
  for (const e of pool) {
    const industryMatch = !e.industries?.length || e.industries.includes('*') || e.industries.includes(project.industry);
    const regionMatch = !e.region || e.region === project.city || (e.region === '内蒙古自治区' && regionCities.includes(project.city));
    if (!industryMatch || !regionMatch) { excluded.push({ id: e.id, title: e.title, reason: !regionMatch ? '不属于当前项目所在地范围' : '所属行业不匹配', officialUrl: e.officialUrl }); continue; }
    const [topic, condition] = conditionFor(e.title);
    const cited = references.filter(r => r.entryId === e.id);
    const hasClue = topic === 'major_hazard' ? list(designReview?.facts).some(f => f.id === 'hazard-grade-text') : ['tank','liquefied_tank'].includes(topic) ? list(facility?.units).some(u => /罐区/.test(u.name)) : topic === 'construction' ? designReview?.status === 'available' : false;
    included.push({ ...e, topic, condition: e.condition || condition, applicationStatus: topic ? 'condition_pending' : 'candidate', applicationLabel: topic ? (hasClue ? '有设计线索 · 待确认现状' : '适用条件待核') : '行业 / 区域候选', citedCount: cited.length, hasClue, reason: cited.length ? '上传资料中有对应引用' : '按企业行业、区域补充的基线候选' });
  }
  return { included, excluded };
}
export function buildLegalReview(project, documents, { catalog = readLegalCatalog(), sources = [], designReview = null, facility = null, asOf = currentDate() } = {}) {
  const extracted = extractLegalReferences(project, documents);
  const references = extracted.map(ref => reviewReference(ref, list(catalog.entries), asOf));
  const priority = { citation_conflict: 0, updated: 1, repealed: 1, partial_update: 2, related_update: 2, upcoming: 3, recheck_due: 4, unverified: 5, version_missing: 6, aligned: 7 };
  references.sort((a,b) => priority[a.status] - priority[b.status] || a.title.localeCompare(b.title, 'zh-CN'));
  const counts = Object.fromEntries(Object.keys(priority).map(s => [s, references.filter(r => r.status === s).length]));
  const own = project?.id ? list(documents).filter(d => d.projectId === project.id) : [];
  const inputDigest = createHash('sha256').update(JSON.stringify({ project, sources: own.map(d => ({ id: d.id, sha256: d.sha256, status: d.status, segments: d.segments })), catalog, asOf })).digest('hex');
  return {
    version: 'LEGAL-INTAKE-1', inputDigest, mode: 'local_verified_registry', asOf, catalogVersion: catalog.version, verifiedOn: catalog.verifiedOn,
    automaticInternetSearch: false, references, counts, total: references.length,
    sourceDocuments: own.map(d => ({ id: d.id, name: d.name, sourceVersion: d.sha256 || '', status: d.status, partial: !!d.partial, references: references.filter(r => r.evidence.some(e => e.documentId === d.id)).length })),
    baseline: buildBaseline(project || {}, list(catalog.entries), sources, references, designReview, facility),
    boundary: '上传引用作为核验线索；仅与已核验的官方版本登记自动对照。未命中项进入待核队列，不自动写成现行法规。历史设计依据与当前运行要求分别核对；本结果不作违法认定。当前尚未配置全库联网搜索和月度自动更新。',
  };
}
export function buildIntakeReadiness({ documents, cases, facility, designReview, capabilities = {} }) {
  const modules = {
    home: true, enterprise: true, regulations: true,
    duties: cases.length > 0 || designReview.findings.length > 0 || designReview.requests.length > 0,
    archives: documents.length > 0,
    graph: documents.some(d => d.status === 'parsed') || cases.length > 0,
    facility: facility.units.length > 0 || documents.some(d => ['design','environment'].includes(d.kind) && d.status === 'parsed'),
    reporting: capabilities.governmentReporting === true,
    scene: capabilities.liveScene === true,
  };
  return { modules, factsAvailable: designReview.facts.length, unlinkedDocuments: documents.filter(d => !cases.some(c => JSON.stringify(c.data).includes(d.id))).length,
    hidden: Object.entries(modules).filter(([,v]) => !v).map(([name]) => ({ name, reason: ['scene','reporting'].includes(name) ? '尚未接通真实数据来源' : '尚无可支撑该展示的资料或记录' })),
    note: '无任务关联的原件和事实仍可展示、检索与归档。未知状态保留待核；暂不展示不等于已确认不适用。' };
}
