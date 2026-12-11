import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const out = new URL('../public-site/', import.meta.url);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(new URL('dist/', root), out, { recursive: true });
await cp(new URL('public-demo/', root), new URL('public-demo/', out), { recursive: true });
let html = await readFile(new URL('index.html', out), 'utf8');
html = html.replace('  <script src="assets/local-workspace.js" defer></script>', '  <script src="public-demo/runtime.js" defer></script>\n  <script src="assets/local-workspace.js" defer></script>');
html = html.replace('</head>', '<style>.public-demo-notice{display:flex;gap:14px;align-items:center;padding:12px 16px;margin:12px 0;background:#e7efe9;border:1px solid #d0ded4;border-radius:12px;font-size:13px;color:#31594a}.public-demo-notice b{white-space:nowrap}.public-demo-notice span{flex:1}.public-demo-notice a{white-space:nowrap;color:#124d43}@media(max-width:650px){.public-demo-notice{flex-wrap:wrap;gap:7px}.public-demo-notice span{flex-basis:100%}}</style>\n</head>');
await writeFile(new URL('index.html', out), html);
let workspace = await readFile(new URL('assets/local-workspace.js', out), 'utf8');
const anchor = '  async function request(path, options = {}) {';
if (!workspace.includes(anchor)) throw new Error('Public transport insertion point has changed.');
workspace = workspace.replace(anchor, `${anchor}\n    return window.MXZPublicDemo.request(path, options);\n`);
workspace = workspace.replaceAll('企业实际资料', '虚构样本资料').replaceAll('已接入企业资料', '已载入虚构样本').replaceAll('企业资料 · 原文可查', '虚构样本 · 示例原文').replaceAll('企业资料与内检', '样本资料与内检');
workspace = workspace.replaceAll('本页使用已保存的企业资料', '本页使用专门生成的虚构样本').replaceAll('企业实据可通过页面内的资料入口查看', '虚构样本可通过页面内的资料入口查看').replaceAll('已保存的企业资料', '虚构演示资料');
await writeFile(new URL('assets/local-workspace.js', out), workspace);
for (const name of ['graph-explorer.js', 'facility-screen.js']) {
  const target = new URL(`assets/${name}`, out);
  let code = await readFile(target, 'utf8');
  code = code.replace("script.src = '/assets/vendor/graph-vendor.js'", "script.src = new URL('assets/vendor/graph-vendor.js', document.baseURI).href");
  code = code.replace("import('/assets/vendor/facility-3d.js')", "import(new URL('assets/vendor/facility-3d.js', document.baseURI).href)");
  await writeFile(target, code);
}
await writeFile(new URL('.nojekyll', out), '');
await writeFile(new URL('404.html', out), '<!doctype html><meta charset="utf-8"><title>返回蒙小智</title><h1>此页面不存在</h1><a href="/mengxiaozhi-safety/">返回蒙小智工作台首页</a>');
console.log(`Public demo built: ${fileURLToPath(out)}`);
