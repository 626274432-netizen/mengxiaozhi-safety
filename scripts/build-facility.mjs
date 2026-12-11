import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('dist/assets/vendor', { recursive: true });
await build({entryPoints:['ui/facility-vendor.mjs'],outfile:'dist/assets/vendor/pixoffice-path.js',bundle:true,minify:true,format:'iife',target:['es2022'],legalComments:'linked',banner:{js:'/* PixOffice path helpers, MIT, Copyright (c) 2026 teejoo. See PIXOFFICE-LICENSE.txt. Source provenance: ui/vendor/pixoffice/UPSTREAM.json. */'}});
await copyFile('ui/vendor/pixoffice/LICENSE','dist/assets/vendor/PIXOFFICE-LICENSE.txt');
console.log('PixOffice 路径模块已构建；工业场景使用本地自绘图形。');

await build({entryPoints:['ui/facility-scene.mjs'],outfile:'dist/assets/vendor/facility-3d.js',bundle:true,minify:true,format:'esm',target:['es2022'],legalComments:'linked',banner:{js:'/* Three.js r186, MIT. See THREE-LICENSE.txt. Schematic geometry is not a measured model. */'}});
await copyFile('node_modules/three/LICENSE','dist/assets/vendor/THREE-LICENSE.txt');
console.log('企业三维沙盘已构建；Three.js 与控制器均从本机加载。');
