// Generate only synthetic data in an isolated temporary store. Never read .local-data.
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/main.mjs';

const temporary = await mkdtemp(path.join(os.tmpdir(), 'mxz-public-sample-'));
const app = await createApp({ dataDir: temporary, env: {} });
try {
  const base = await app.listen(0);
  const boot = await fetch(`${base}/api/bootstrap`);
  const cookie = boot.headers.get('set-cookie').split(';')[0];
  const { csrfToken, capabilities } = await boot.json();
  async function req(route, method = 'GET', body) {
    const headers = { Cookie: cookie, 'X-MXZ-CSRF': csrfToken };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(`${route}: ${JSON.stringify(data)}`);
    return data;
  }
  const { project } = await req('/api/examples', 'POST', {});
  const construction = await readFile(new URL('../examples/06-建设内容演示专篇.txt', import.meta.url));
  const { document } = await app.receiveDocument(project.id, '06-虚构企业建设内容.txt', 'design', 'text/plain', construction);
  const facilityPath = `/api/projects/${project.id}/facility`;
  const extracted = await req(`${facilityPath}/extract`, 'POST', { documentId: document.id, expectedRevision: 0 });
  const initial = await req(`/api/projects/${project.id}`);
  const units = extracted.candidates.map((unit, index) => ({ ...unit, confirmed: true, caseIds: index === 0 ? [initial.cases[0].id] : [], notes: '公开演示专用虚构单元，位置仅作示意。' }));
  if (units.length < 5) throw new Error('Synthetic construction sample did not produce enough units.');
  const now = Date.now();
  const operations = units.slice(0, 3).map((unit, index) => ({
    id: `demo-operation-${index + 1}`, unitId: unit.id, contractor: index === 1 ? '示例安装队 B（虚构）' : '示例检修队 A（虚构）',
    workName: ['设备检维修（演示）', '储罐附件检查（演示）', '消防泵维护（演示）'][index],
    permitType: ['动火作业', '高处作业', '检维修作业'][index], permitNo: index === 1 ? '' : `DEMO-2026-${index + 1}`,
    peopleCount: [4, 3, 2][index], status: 'active', startAt: new Date(now - 3600000).toISOString(), endAt: new Date(now + 3600000).toISOString(),
    notes: '演示快照：固定样例，不代表实时作业或真实人员。',
  }));
  await req(facilityPath, 'PUT', { expectedRevision: 0, sourceDocumentId: document.id, units, operations });
  const snapshot = await req(`/api/projects/${project.id}`);
  const library = await req('/api/library');
  const originals = {};
  for (const doc of snapshot.documents) originals[doc.id] = (await readFile(app.store.blobPath(project.id, doc.id))).toString('utf8');
  const sample = { notice: '全部企业、人员、作业和原件均为专门生成的虚构演示样本。', capturedAt: new Date(now).toISOString(), snapshot, library, originals,
    capabilities: { ...capabilities, publicDemo: true, modelConfigured: false, governmentReporting: false, automaticLegalSearch: false },
  };
  await mkdir(new URL('../public-demo/', import.meta.url), { recursive: true });
  await writeFile(new URL('../public-demo/sample.json', import.meta.url), JSON.stringify(sample, null, 2) + '\n');
  console.log(`Generated fictional sample: ${snapshot.documents.length} documents, ${units.length} units, ${operations.length} operations.`);
} finally {
  await app.close();
  await rm(temporary, { recursive: true, force: true });
}
