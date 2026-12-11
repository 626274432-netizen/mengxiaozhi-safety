# GitHub Pages 公开交互演示

公开入口：https://626274432-netizen.github.io/mengxiaozhi-safety/

仓库：https://github.com/626274432-netizen/mengxiaozhi-safety

## 发布结构

- `dist/`：本地完整版前端，继续由 `npm start` 提供。
- `server/`：本地 Node.js + SQLite 后端源码。
- `public-demo/`：专门生成的虚构快照和只读演示适配器。
- `public-site/`：`npm run build:public` 生成，仅这个目录会发布到 Pages。
- `.github/workflows/pages.yml`：提交到 `main` 时自动测试、构建、发布。

公开构建把原前端的请求函数接到只读样本适配器；它仅加载静态样本，不向 `/api/` 发出请求。真实上传、业务写入和模型调用明确提示使用本地完整版。监管上报沿用原来的模拟预览和模拟回执。

九个模块全部保留；图谱和沙盘复用原来的三维引擎。沙盘示例固定在样本生成时点，图谱可检查虚构 SOP 培训材料缺口。原版演示还可体验变更与作业票关联、规程培训关联的补齐对照。

## 数据范围

源代码通过白名单复制，没有复制旧 `.git` 历史、`.openai` 托管配置、`.env`、数据库、上传原件、私有备份或本机 OCR 二进制。样本生成器固定使用全新的系统临时目录和合成文本；完成后删除该临时目录。

所有标准名称、条款引用和法规登记均为已有原型内容，核验日期可见，不声称是最新有效法规清单。运行中的本地真实项目未改动。

## 域名

这是账号免费 `github.io` 域名下的独立项目地址，可脱离本机独立访问。用户如另有自有域名，可在 GitHub Pages 设置中绑定并在域名服务商配置 DNS；本次没有购买域名或改动其他域名记录。

参考：[GitHub Pages 官方说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)、[Actions 发布配置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。
