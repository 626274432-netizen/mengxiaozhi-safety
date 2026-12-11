import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../public-demo/runtime.js', import.meta.url), 'utf8');
const sample = JSON.parse(await readFile(new URL('../public-demo/sample.json', import.meta.url), 'utf8'));

test('public demo transport reads only the synthetic static file and rejects business writes', async () => {
  const requests = [], window = {};
  vm.runInNewContext(source, { window, URL, structuredClone,
    document: { currentScript: { src: 'https://example.invalid/public-demo/runtime.js' }, addEventListener() {} },
    fetch: async url => { requests.push(String(url)); return { ok: true, json: async () => sample }; },
  });
  const api = window.MXZPublicDemo.request;
  const boot = await api('/api/bootstrap');
  assert.match(boot.projects[0].name, /虚构/);
  assert.equal(boot.capabilities.modelConfigured, false);
  const path = `/api/projects/${sample.snapshot.project.id}`;
  const snapshot = await api(path);
  snapshot.project.name = 'should not change fixture';
  assert.match((await api(path)).project.name, /虚构/);
  assert.equal((await api(`${path}/facility`)).facility.units.length, 6);
  assert.equal((await api(`${path}/documents/${sample.snapshot.documents[0].id}`)).document.id, sample.snapshot.documents[0].id);
  for (const method of ['POST','PUT','DELETE','PATCH']) await assert.rejects(api(path, { method, body: 'private user content' }), /公开交互演示/);
  await assert.rejects(api('/api/projects/other-project'), /未提供/);
  assert.deepEqual(requests, ['https://example.invalid/public-demo/sample.json']);
});

test('public fixture contains only declared fictional project and same-project evidence', () => {
  const raw = JSON.stringify(sample);
  assert.doesNotMatch(raw, /\/Users\/|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/);
  assert.match(sample.notice, /全部.*虚构/);
  const pid = sample.snapshot.project.id;
  assert.ok(sample.snapshot.documents.every(doc => doc.projectId === pid && sample.originals[doc.id]));
  assert.ok(sample.snapshot.cases.every(item => item.projectId === pid));
  assert.equal(sample.snapshot.facility.operations.length, 3);
});
