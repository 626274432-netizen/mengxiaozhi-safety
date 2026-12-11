import { parseInline } from './parsers.mjs';
try {
  const result = await parseInline(process.argv[2], process.argv[3]);
  process.send(result, () => process.exit(0));
} catch {
  process.send({ status: 'parse_failed', segments: [], candidates: {}, warnings: ['内容提取失败；原件已保留。请核对格式、密码或文件完整性。'] }, () => process.exit(0));
}
