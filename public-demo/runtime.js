/* Public-only transport: fixed fictional samples, no business API or uploaded files. */
(() => {
  'use strict';
  const samplePromise = fetch(new URL('./sample.json', document.currentScript.src)).then(response => {
    if (!response.ok) throw new Error('演示样本加载失败，请刷新页面。');
    return response.json();
  });
  const explanation = '这是公开交互演示。企业、人员、作业与原件均为虚构样例；真实资料上传、业务保存、AI 分析和政府报送需在本地完整版或另行配置的服务中完成。';
  async function request(route, options = {}) {
    const sample = await samplePromise;
    if (options.method && options.method !== 'GET') throw new Error(explanation);
    const snapshot = sample.snapshot;
    if (route === '/api/bootstrap') return { projects: [snapshot.project], capabilities: sample.capabilities, csrfToken: '' };
    if (route === '/api/system') return { version: '2.0.0-public-demo', capabilities: sample.capabilities, storage: { mode: '虚构演示快照', persistent: false }, notice: explanation };
    if (route === '/api/library') return structuredClone(sample.library);
    const base = `/api/projects/${snapshot.project.id}`;
    if (route === base) return structuredClone(snapshot);
    if (route === `${base}/facility`) return { facility: structuredClone(snapshot.facility) };
    const doc = snapshot.documents.find(item => route === `${base}/documents/${item.id}`);
    if (doc) return { document: structuredClone(doc) };
    throw new Error('公开演示未提供此业务操作。可从源码仓库启动本地完整版。');
  }
  window.MXZPublicDemo = { request };
  const blockedActions = new Set(['lw-upload-open', 'lw-example', 'lw-analyze', 'lw-reparse', 'lw-case-new', 'lw-project-switch']);
  document.addEventListener('click', async event => {
    const link = event.target.closest('a[href]');
    if (link && new URL(link.href).pathname.startsWith('/api/')) {
      event.preventDefault(); event.stopImmediatePropagation();
      const sample = await samplePromise;
      const id = new URL(link.href).pathname.split('/')[5];
      if (sample.originals[id] !== undefined) {
        showModal('虚构样本原件', `<p>仅供体验，不是真实企业资料。</p><pre style="white-space:pre-wrap">${escapeHTML(sample.originals[id])}</pre>`);
      } else showModal('公开演示说明', `<p>${explanation}</p>`);
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    const facilityAction = event.target.closest('[data-mxf]')?.dataset.mxf;
    if (blockedActions.has(action) || ['import','upload','manual','operation-new','edit'].includes(facilityAction)) {
      event.preventDefault(); event.stopImmediatePropagation();
      showModal('公开演示说明', `<p>${explanation}</p><p>你可以继续探索图谱、切换沙盘视角、查看作业票和档案，以及体验模拟报送。</p><a class="primary-btn" href="https://github.com/626274432-netizen/mengxiaozhi-safety" target="_blank" rel="noopener">查看完整源码与本地启动方法 ↗</a>`);
    }
  }, true);
  document.addEventListener('submit', event => {
    if (event.target.id?.startsWith('lw-') || event.target.closest('#mxf-app')) {
      event.preventDefault(); event.stopImmediatePropagation(); notify(explanation);
    }
  }, true);
  function labelPublicDemo() {
    const labels = [
      ['.demo-badge', '公开交互演示 · 虚构数据'], ['.sidebar-version span', 'GitHub Pages 演示版'],
      ['.page-footer small', '公开演示 · 全部为虚构样例 · 无真实企业上传、在线模型或政府报送'],
      ['.mxg-project-chip small', '虚构演示样本'], ['#mxf-sync', '演示快照 · 非实时现场'], ['#mxf-connection-state', '样例展示'],
    ];
    for (const [selector, value] of labels) { const el = document.querySelector(selector); if (el && el.textContent !== value) el.textContent = value; }
  }
  document.addEventListener('DOMContentLoaded', () => {
    const notice = document.createElement('aside'); notice.className = 'public-demo-notice'; notice.setAttribute('aria-label', '公开演示说明');
    notice.innerHTML = '<b>公开交互演示</b><span>所有企业、人员及作业均为虚构样例；沙盘是示意布局，法规展示不代表实时核验。</span><a href="https://github.com/626274432-netizen/mengxiaozhi-safety" target="_blank" rel="noopener">源代码 ↗</a>';
    document.getElementById('main').prepend(notice);
    new MutationObserver(labelPublicDemo).observe(document.body, { childList: true, subtree: true });
    labelPublicDemo();
  });
})();
