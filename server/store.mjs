import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { evaluateCase, validateCase } from './evaluator.mjs';
import { emptyFacility, extractFacilityCandidates, validateFacilityInput, deriveFacility } from './facility.mjs';
import { buildDesignReview } from './design-review.mjs';
import { buildLegalReview, buildIntakeReadiness, readSourceLibrary } from './legal-review.mjs';

export const industries = ['矿山', '危险化学品', '金属冶炼', '建筑施工', '道路运输'];
export function fail(status, code, message) { return Object.assign(new Error(message), { status, code }); }
export const blankCase = () => ({
  applicability: 'unknown', applicabilityNote: '', procedureNumber: '', version: '', effectiveDate: '', inUse: null,
  procedureDocumentId: '', procedureLocator: '', policyDocumentId: '', policyLocator: '', requirementConfirmed: false,
  beforeUseRequired: null, assessmentRequired: null, rosterDocumentId: '', rosterLocator: '', people: [], training: [],
  coverage: { status: 'unknown', from: '', to: '', sourceDocumentIds: [], note: '' }, businessStatus: 'in_progress', notes: '',
});
const timestamp = () => new Date().toISOString();
const parse = row => row ? JSON.parse(row.json) : null;

export class Store {
  constructor(directory) {
    this.directory = path.resolve(directory);
    this.blobs = path.join(this.directory, 'originals');
    mkdirSync(this.blobs, { recursive: true, mode: 0o700 });
    chmodSync(this.directory, 0o700);
    this.db = new DatabaseSync(path.join(this.directory, 'workspace.sqlite'));
    chmodSync(path.join(this.directory, 'workspace.sqlite'), 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);
      INSERT OR IGNORE INTO schema_version VALUES (1);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner TEXT NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), sha256 TEXT NOT NULL, name TEXT NOT NULL, blob TEXT NOT NULL, json TEXT NOT NULL, UNIQUE(project_id,sha256));
      CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evaluations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), case_id TEXT NOT NULL REFERENCES cases(id), digest TEXT NOT NULL, evaluated_at TEXT NOT NULL, json TEXT NOT NULL, inputs TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS eval_case_idx ON evaluations(case_id,evaluated_at);
      CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, project_id TEXT, at TEXT NOT NULL, event TEXT NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS facilities (project_id TEXT PRIMARY KEY REFERENCES projects(id), revision INTEGER NOT NULL, json TEXT NOT NULL);
      INSERT OR IGNORE INTO schema_version VALUES (2);
    `);
    // A prior process may have exited after preserving an original and before parsing it.
    const interrupted = this.db.prepare('SELECT id,json FROM documents').all();
    for (const row of interrupted) {
      const doc = parse(row);
      if (doc.status === 'processing') {
        doc.status = 'parse_failed';
        doc.warnings = ['上次内容提取被中断，原件已保留，可下载后重新提交内容或补充文字版。'];
        this.db.prepare('UPDATE documents SET json=? WHERE id=?').run(JSON.stringify(doc), doc.id);
      }
    }
  }
  close() { this.db.close(); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  audit(projectId, event, data = {}) { this.db.prepare('INSERT INTO audit VALUES (?,?,?,?,?)').run(randomUUID(), projectId, timestamp(), event, JSON.stringify(data)); }
  projects() { return this.db.prepare('SELECT json FROM projects WHERE owner=? ORDER BY rowid DESC').all('local-owner').map(parse); }
  project(id) {
    const project = parse(this.db.prepare('SELECT json FROM projects WHERE id=? AND owner=?').get(id, 'local-owner'));
    if (!project) throw fail(404, 'PROJECT_NOT_FOUND', '本地工作空间没有此企业项目。');
    return project;
  }
  createProject(input) {
    if (!input || typeof input !== 'object') throw fail(422, 'INVALID_PROJECT', '请填写企业资料。');
    for (const key of ['name', 'site', 'industry', 'city']) if (typeof input[key] !== 'string' || !input[key].trim() || input[key].length > 180) throw fail(422, 'INVALID_PROJECT', '请完整填写企业名称、场所、行业和盟市（每项不超过180字）。');
    if (!industries.includes(input.industry)) throw fail(422, 'INVALID_INDUSTRY', '请选择支持的五类行业。');
    const project = Object.fromEntries(['name', 'site', 'industry', 'city'].map(k => [k, input[k].trim()]));
    Object.assign(project, { id: randomUUID(), createdAt: timestamp() });
    this.transaction(() => {
      this.db.prepare('INSERT INTO projects VALUES (?,?,?)').run(project.id, 'local-owner', JSON.stringify(project));
      this.audit(project.id, 'project.created', { projectId: project.id });
    });
    return project;
  }
  documents(projectId) { this.project(projectId); return this.db.prepare('SELECT json FROM documents WHERE project_id=? ORDER BY rowid DESC').all(projectId).map(parse); }
  document(projectId, id) {
    this.project(projectId);
    const doc = parse(this.db.prepare('SELECT json FROM documents WHERE project_id=? AND id=?').get(projectId, id));
    if (!doc) throw fail(404, 'DOCUMENT_NOT_FOUND', '本项目没有此资料。');
    return doc;
  }
  blobPath(projectId, id) {
    this.document(projectId, id);
    return path.join(this.blobs, this.db.prepare('SELECT blob FROM documents WHERE project_id=? AND id=?').get(projectId, id).blob);
  }
  duplicate(projectId, sha) { this.project(projectId); return parse(this.db.prepare('SELECT json FROM documents WHERE project_id=? AND sha256=?').get(projectId, sha)); }
  addDocument(projectId, input, blob) {
    this.project(projectId);
    const duplicate = this.duplicate(projectId, input.sha256);
    if (duplicate) { this.audit(projectId, 'document.duplicate_received', { documentId: duplicate.id, receivedName: input.name, receivedKind: input.kind }); return { document: duplicate, duplicate: true }; }
    if (this.documents(projectId).length >= 200) throw fail(422, 'DOCUMENT_LIMIT', '本地首版每个企业最多200份原件，请新建对应场所项目。');
    const previous = parse(this.db.prepare('SELECT json FROM documents WHERE project_id=? AND name=? ORDER BY rowid DESC LIMIT 1').get(projectId, input.name));
    const doc = { ...input, id: randomUUID(), projectId, createdAt: timestamp(), previousVersionId: previous?.id ?? null };
    this.transaction(() => {
      this.db.prepare('INSERT INTO documents VALUES (?,?,?,?,?,?)').run(doc.id, projectId, doc.sha256, doc.name, blob, JSON.stringify(doc));
      this.audit(projectId, 'document.received', { documentId: doc.id, sha256: doc.sha256, previousVersionId: doc.previousVersionId });
    });
    return { document: doc, duplicate: false };
  }
  updateDocument(projectId, id, values, event = 'document.parsed') {
    const doc = this.document(projectId, id);
    const allowed = Object.fromEntries(Object.entries(values).filter(([key]) => ['status', 'segments', 'warnings', 'candidates', 'partial', 'analysis'].includes(key)));
    const updated = { ...doc, ...allowed };
    this.transaction(() => {
      this.db.prepare('UPDATE documents SET json=? WHERE project_id=? AND id=?').run(JSON.stringify(updated), projectId, id);
      this.audit(projectId, event, { documentId: id, status: updated.status });
      for (const item of this.cases(projectId)) this.evaluate(projectId, item.id);
    });
    return updated;
  }
  facilityState(projectId) {
    this.project(projectId);
    return parse(this.db.prepare('SELECT json FROM facilities WHERE project_id=?').get(projectId)) || emptyFacility(projectId);
  }
  facility(projectId) { return deriveFacility(this.facilityState(projectId), this.cases(projectId), this.documents(projectId)); }
  extractFacility(projectId, input) {
    const current = this.facilityState(projectId);
    if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision !== current.revision) throw fail(409, 'FACILITY_REVISION_CONFLICT', '建设登记已更新，请刷新后再提取候选；已有确认内容未被修改。');
    if (typeof input.documentId !== 'string' || !input.documentId) throw fail(422, 'INVALID_FACILITY_SOURCE', '请选择要提取的建设资料原件。');
    const document = this.document(projectId, input.documentId);
    return extractFacilityCandidates(document, current);
  }
  saveFacility(projectId, input) {
    this.project(projectId);
    return this.transaction(() => {
      const current = this.facilityState(projectId);
      if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision !== current.revision) throw fail(409, 'FACILITY_REVISION_CONFLICT', '建设登记已被更新，请刷新并核对最新内容后保存；本次没有覆盖已保存数据。');
      const now = timestamp();
      const validated = validateFacilityInput(input, { projectId, documents: this.documents(projectId), cases: this.cases(projectId), existing: current, now });
      const next = { projectId, revision: current.revision + 1, ...validated, updatedAt: now, layoutMode: 'schematic', physicalState: 'not_connected' };
      this.db.prepare('INSERT INTO facilities(project_id,revision,json) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision,json=excluded.json').run(projectId, next.revision, JSON.stringify(next));
      this.audit(projectId, 'facility.updated', { revision: next.revision, previousRevision: current.revision, sourceDocumentId: next.sourceDocumentId, unitIds: next.units.map(unit => unit.id), confirmedUnits: next.units.filter(unit => unit.confirmed).length, operationIds: next.operations.map(operation => operation.id) });
      return deriveFacility(next, this.cases(projectId), this.documents(projectId));
    });
  }
  cases(projectId) { this.project(projectId); return this.db.prepare('SELECT json FROM cases WHERE project_id=? ORDER BY rowid DESC').all(projectId).map(parse); }
  case(projectId, id) {
    this.project(projectId);
    const item = parse(this.db.prepare('SELECT json FROM cases WHERE project_id=? AND id=?').get(projectId, id));
    if (!item) throw fail(404, 'CASE_NOT_FOUND', '本项目没有此工作记录。');
    return item;
  }
  createCase(projectId, title) {
    this.project(projectId);
    if (typeof title !== 'string' || !title.trim() || title.length > 180) throw fail(422, 'INVALID_TITLE', '请填写工作标题（不超过180字）。');
    if (this.cases(projectId).length >= 100) throw fail(422, 'CASE_LIMIT', '本地首版每个企业最多100项规程关联工作。');
    const item = { id: randomUUID(), projectId, title: title.trim(), revision: 1, createdAt: timestamp(), updatedAt: timestamp(), data: blankCase(), evaluation: null };
    this.transaction(() => {
      this.db.prepare('INSERT INTO cases VALUES (?,?,?,?)').run(item.id, projectId, item.revision, JSON.stringify(item));
      this.audit(projectId, 'case.created', { caseId: item.id, revision: 1 });
      this.evaluate(projectId, item.id);
    });
    return this.case(projectId, item.id);
  }
  validateData(projectId, input) {
    const validation = validateCase(input);
    if (!validation.valid) throw fail(422, 'INVALID_CASE', validation.errors.map(e => `${e.field}：${e.message}`).join('；'));
    if (input.people?.length > 1000 || input.training?.length > 2000) throw fail(422, 'CASE_LIMIT', '受影响人员最多1000人，培训记录最多2000条，请按工作范围拆分。');
    if (JSON.stringify(input).length > 600000) throw fail(413, 'CASE_TOO_LARGE', '工作记录过大，请按范围拆分。');
    const data = { ...blankCase(), ...Object.fromEntries(Object.entries(input).filter(([k]) => Object.hasOwn(blankCase(), k))) };
    if (!['in_progress', 'closed'].includes(data.businessStatus)) throw fail(422, 'INVALID_CASE', '业务状态只能为进行中或已闭环。');
    const ids = [data.procedureDocumentId, data.policyDocumentId, data.rosterDocumentId, ...(data.coverage?.sourceDocumentIds || []), ...(data.training || []).map(r => r.documentId)].filter(Boolean);
    const own = new Set(this.documents(projectId).map(d => d.id));
    if (ids.some(id => !own.has(id))) throw fail(422, 'FOREIGN_DOCUMENT', '所引用资料不属于当前企业，不能跨企业关联。');
    return data;
  }
  updateCase(projectId, id, input) {
    const data = this.validateData(projectId, input.data);
    return this.transaction(() => {
      const item = this.case(projectId, id);
      if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== item.revision) throw fail(409, 'REVISION_CONFLICT', '这项工作已被更新。请刷新并核对最新资料后再保存，系统未覆盖旧记录。');
      Object.assign(item, { revision: item.revision + 1, data, updatedAt: timestamp() });
      this.db.prepare('UPDATE cases SET revision=?,json=? WHERE project_id=? AND id=?').run(item.revision, JSON.stringify(item), projectId, id);
      this.audit(projectId, 'case.updated', { caseId: id, revision: item.revision });
      this.evaluate(projectId, id);
      return this.case(projectId, id);
    });
  }
  evaluate(projectId, id) {
    const item = this.case(projectId, id);
    const documents = this.documents(projectId);
    const evaluation = evaluateCase({ ...item.data, projectId }, documents);
    if (item.evaluation?.inputsDigest === evaluation.inputsDigest) return item.evaluation;
    Object.assign(evaluation, { id: randomUUID(), caseId: id, projectId, caseRevision: item.revision });
    this.db.prepare('INSERT INTO evaluations VALUES (?,?,?,?,?,?,?)').run(evaluation.id, projectId, id, evaluation.inputsDigest, evaluation.evaluatedAt, JSON.stringify(evaluation), JSON.stringify({ data: item.data, documents: documents.map(d => ({ id: d.id, sha256: d.sha256, status: d.status, partial: d.partial, segments: d.segments })) }));
    item.evaluation = evaluation;
    this.db.prepare('UPDATE cases SET json=? WHERE project_id=? AND id=?').run(JSON.stringify(item), projectId, id);
    this.audit(projectId, 'case.evaluated', { caseId: id, evaluationId: evaluation.id, status: evaluation.status });
    return evaluation;
  }
  snapshot(projectId, capabilities) {
    const project = this.project(projectId);
    this.transaction(() => { for (const item of this.cases(projectId)) this.evaluate(projectId, item.id); });
    const cases = this.cases(projectId), documents = this.documents(projectId);
    const evaluations = this.db.prepare('SELECT json FROM evaluations WHERE project_id=? ORDER BY rowid DESC LIMIT 2000').all(projectId).map(parse);
    const uniqueLinks = new Set(cases.flatMap(c => c.evaluation?.archiveLinks || []).map(l => `${l.documentId}:${l.element}`));
    const facility = this.facility(projectId);
    const designReview = buildDesignReview(project, documents, facility);
    const library = readSourceLibrary();
    const legalReview = buildLegalReview(project, documents, { catalog: library.verifiedCatalog, sources: library.sources, designReview, facility });
    const intake = buildIntakeReadiness({ documents, cases, facility, designReview, capabilities });
    for (const link of designReview.archiveLinks) uniqueLinks.add(`${link.documentId}:${link.element}`);
    return { project, documents, cases, evaluations, facility, designReview, legalReview, intake, summary: { documents: documents.length, cases: cases.length, pending: cases.filter(c => c.evaluation?.status === 'pending').length, gaps: cases.filter(c => c.evaluation?.status === 'gap').length, complete: cases.filter(c => c.evaluation?.status === 'complete').length, archiveLinks: uniqueLinks.size, designFindings: designReview.findings.length, materialsPending: designReview.requests.filter(item => item.status === 'pending').length }, capabilities };
  }
  export(projectId, capabilities) {
    const snapshot = this.snapshot(projectId, capabilities);
    return { format: 'MXZ-LOCAL-EXPORT-1', exportedAt: timestamp(), ...snapshot, evaluations: this.db.prepare('SELECT json FROM evaluations WHERE project_id=? ORDER BY rowid').all(projectId).map(parse), evaluationInputs: this.db.prepare('SELECT id,inputs FROM evaluations WHERE project_id=? ORDER BY rowid').all(projectId).map(row => ({ evaluationId: row.id, ...JSON.parse(row.inputs) })), audit: this.db.prepare('SELECT at,event,json FROM audit WHERE project_id=? ORDER BY rowid').all(projectId).map(row => ({ at: row.at, event: row.event, data: JSON.parse(row.json) })), notice: '本文件为本地数据及评价历史导出，不含原件二进制，不是政府报送包。完整备份请保留整个.local-data目录。' };
  }
}
