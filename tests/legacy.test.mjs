import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const assets = new URL('../dist/assets/', import.meta.url);
function reportingContext() {
  const context = { window: {}, handlers: {}, input: { value: '', focus() {} }, exported: null, notifications: [], render() {}, closeModal() {}, showModal() {}, icon() { return ''; }, note() { return ''; }, setTimeout() {} };
  context.notify = value => context.notifications.push(value);
  context.document = { addEventListener() {}, getElementById() { return context.input; }, createElement() { return { click() {} }; } };
  context.Blob = class { constructor(parts) { this.parts = parts; } };
  context.URL = { createObjectURL(blob) { context.exported = JSON.parse(blob.parts.join('')); return 'blob:test'; }, revokeObjectURL() {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(new URL('operations.js', assets), 'utf8'), context);
  context.run = code => vm.runInContext(code, context);
  context.read = code => JSON.parse(context.run(`JSON.stringify(${code})`));
  return context;
}

test('file queue preserves two versions with same name and size', () => {
  const context = { state: { files: [] }, renderFiles() {} };
  vm.createContext(context);
  const source = fs.readFileSync(new URL('app.js', assets), 'utf8').split('\n').find(line => line.startsWith('function addFiles('));
  vm.runInContext(source, context);
  context.selection = [{ name: '规程.pdf', size: 3, contents: 'ABC' }, { name: '规程.pdf', size: 3, contents: 'XYZ' }];
  vm.runInContext('addFiles(selection)', context);
  assert.equal(context.state.files.length, 2);
  assert.equal(context.state.files[1].contents, 'XYZ');
});

test('corrected fields and provenance are included in the same preview and export snapshot', () => {
  const context = reportingContext();
  context.input.value = '合成样例监护人';
  context.run("handlers['report-fix']({dataset:{id:'R04'}})");
  context.input.value = '易制毒';
  context.run("handlers['report-fix']({dataset:{id:'R03'}});showBatch();downloadExamplePackage()");
  const snapshot = context.read('reportState.preview');
  assert.deepEqual(context.exported, snapshot);
  const permit = snapshot.jobs.find(job => job.id === 'R04');
  assert.equal(permit.fields.guardian, '合成样例监护人');
  assert.equal(permit.corrections[0].scope, 'reporting_copy_only');
  assert.equal(permit.data_revision, 1);
  assert.equal(snapshot.jobs.find(job => job.id === 'R03').fields.chemical_category, '易制毒');
  assert.equal(context.run("fieldWork.find(w=>w.id==='W04').monitor"), '待补充');
  assert.equal(context.exported.not_for_government_submission, true);
});

test('changed data invalidates the preview before simulated sending', () => {
  const context = reportingContext();
  context.run('showBatch(); reportJobs[0].records=99; simulateReport()');
  assert.equal(context.run('reportState.receipts.length'), 0);
  assert.match(context.notifications.at(-1), /重新预览/);
});

test('simulated receipts retain immutable submitted snapshot and blocked jobs are skipped', () => {
  const context = reportingContext();
  context.input.value = '合成样例监护人';
  context.run("handlers['report-fix']({dataset:{id:'R04'}});showBatch();simulateReport()");
  const receipts = context.read('reportState.receipts');
  assert.equal(receipts.length, 4);
  assert.equal(receipts.some(receipt => receipt.job === 'R03'), false);
  assert.equal(receipts.find(receipt => receipt.job === 'R04').payload.fields.guardian, '合成样例监护人');
  assert.ok(receipts.every(receipt => receipt.snapshot_id.startsWith('DEMO-SNAPSHOT-')));
  context.run("reportJobs.find(j=>j.id==='R04').exampleCorrection.value='后续变化'");
  assert.equal(context.read("reportState.receipts.find(r=>r.job==='R04')").payload.fields.guardian, '合成样例监护人');
});

test('repeating the same simulated submission does not create duplicate receipts', () => {
  const context = reportingContext();
  context.run('showBatch();simulateReport();showBatch();simulateReport()');
  assert.equal(context.run('reportState.receipts.length'), 3);
  assert.equal(context.run('new Set(reportState.receipts.map(r=>r.job)).size'), 3);
});
