# 企业动态沙盘浏览器验收

2026-10-19，最终业务范围：设计专篇/环评建单元，承包商和作业票监督。验收使用独立的 127.0.0.1:4181 与 `../tmp/facility-browser-data`，日常4180数据不写入验收作业。

## 实际完成的操作

- 在IAB打开整理入口，从虚构专篇提取6个候选；原料罐区、辅助仓库保留完整名称。
- 未勾选原文核对时保存被阻止；勾选后6个单元存入SQLite并反映到统计与地图。
- 在甲醇车间登记虚构承包商、动火票QA-HW-001、5人及有效作业时间；保存后统计1家/1项/5人次，点装置可查看票号。
- 在原料罐区尝试同票号重叠时间，得到去重错误，未新增重复票。改为QA-MT-002后保存3人，统计1家/2项/8人次。
- 将第二条作业的结束时间改为已过去而保留在作业状态，页面提示状态待核对，当前统计降至1项/5人次，旧3人登记仍可查看。
- Chrome独立标签经刷新读取持久化的上述数据，验证画布点选、平移、缩放、恢复、承包商分布及点击后按承包商筛选票；状态与票号组合筛选正常。
- 桌面1470×1100、窄屏390×844无横向溢出，控制台无错误。桌面卡片悬停scale1.02、上移3px；嵌套父卡与Canvas不变；390窄屏停用放大。
- 日常服务更新并重启后读取核对：原有5份原件、1项complete工作、1项历史问题仍在；建设单元与作业记录均为0，无测试数据混入。上传入口显示设计专篇、环评、作业票/承包商记录分类。

## 证据

上一级tmp/目录：

- facility-supervision-verification.json：Chrome只读交互与布局结果。
- facility-supervision-desktop-overview.png：最终桌面图，仓库为建筑、储罐区为罐体。
- facility-supervision-desktop-pending.png：超时作业待核对。
- facility-supervision-mobile-overview.png、mobile-map.png、mobile-ledger.png、mobile-contractors.png：390窄屏。
- card-motion-verification.json：通用卡片悬停与嵌套反馈。
- facility-qa/live-preservation.json：日常4180数据只读核对结果。

测试服务已停止，临时验收浏览器页已关闭；本地日常服务保留4180。窄屏为桌面浏览器模式，不表示手机实机或跨设备联网已经验收。证据失配再确认分支与网络交错使用自动化/定向VM验证，未冒充浏览器实操。完整自动化为155项通过，见test-results-facility.txt；证据与并发复核见facility-review-2026-10-19.md。
