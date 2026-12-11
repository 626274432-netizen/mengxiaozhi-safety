# 蒙小智 · 安全总监工作台

**用蒙小智管安全，不做企业背锅人。**

- 公开交互演示：https://626274432-netizen.github.io/mengxiaozhi-safety/
- 完整源码：https://github.com/626274432-netizen/mengxiaozhi-safety
- 九个功能区：互动工作台、企业资料、法规与监管资料、履职展示、标准化档案、合规关系图谱、监管上报、企业动态沙盘、今日现场。

## 公开演示与本地完整版

公开网站通过 GitHub Pages 发布，使用专门生成的虚构企业、人员、资料与作业样本。支持图谱三维旋转/二维切换、节点搜索与证据查看、三维沙盘与作业票展示、20 要素档案和模拟报送。模拟回执不代表实际政府提交，沙盘位置不代表测绘坐标，样本日期及法规登记不代表实时核验。

公开网站不接收真实企业资料，不运行在线模型、不保存业务写入，也不携带本机数据库、原件、环境配置或旧 Git 历史。源码包含可独立本地运行的 Node.js 后端和 SQLite 工作空间。

```sh
npm ci
npm start
# http://localhost:4180/
```

需要 Node.js 24+。本地真实文件只写入已忽略的 `.local-data/`。云端多用户使用需另行部署后端、身份授权和数据存储，GitHub Pages 只托管公开演示静态页面。

## 维护与再次发布

```sh
npm test
npm run build:public
# 静态产物：public-site/
```

推送 `main` 后，GitHub Actions 先测试，再构建并发布 Pages。`public-demo/sample.json` 是虚构样本；需要重新生成时执行 `npm run sample:public`，该命令只创建并删除系统临时目录，不读取现有企业数据库。更新 Three.js / 图谱资源时运行 `npm run build:ui` 和 `npm run build:facility`。

完整实现说明见 [本地工作台说明](docs/local-workspace-readme.md)，公开发布细节见 [发布说明](docs/github-pages.md)。第三方许可保留在 `docs/third-party-ui-notices/`、`ui/vendor/` 和 `dist/assets/vendor/`；公开源码不改变第三方许可证约束。
