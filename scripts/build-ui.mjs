import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
// 3d-force-graph 1.80.1 dispatches a synthetic touch pointerup without an ID.
// Three r186 OrbitControls mistakes it for a second touch and reads an absent
// position after mouse node drags. Reset this control using its public lifecycle
// instead. Keep the original fallback for controls without that lifecycle.
const navigationCompatibility = {
  name: 'mxz-orbit-drag-release',
  setup(builder) {
    builder.onLoad({ filter: /3d-force-graph\/dist\/3d-force-graph\.mjs$/ }, async args => {
      let contents = await readFile(args.path, 'utf8');
      const original = `controls.domElement && controls.domElement.ownerDocument && controls.domElement.ownerDocument.dispatchEvent(
            // simulate mouseup to ensure the controls don't take over after dragend
            new PointerEvent('pointerup', {
              pointerType: 'touch'
            }));`;
      if (contents.split(original).length !== 2) throw new Error('Graph dependency changed; review drag-release compatibility before building.');
      contents = contents.replace(original, `if (typeof controls.disconnect === 'function' && typeof controls.connect === 'function') {
              const element = controls.domElement;
              controls.disconnect();
              controls.connect(element);
            } else { ${original} }`);
      return { contents, loader: 'js' };
    });
  }
};
await mkdir('dist/assets/vendor', { recursive: true });
const result = await build({ entryPoints: ['ui/graph-vendor.mjs'], outfile: 'dist/assets/vendor/graph-vendor.js', bundle: true, minify: true, format: 'iife', target: ['es2022'], legalComments: 'linked', metafile: true, sourcemap: false,
  plugins: [navigationCompatibility],
  banner: { js: '/* Open-source notices: THIRD-PARTY-UI-LICENSES.txt. Local drag-release compatibility adjustment: scripts/build-ui.mjs. */' } });
await writeFile('docs/graph-bundle-inputs.json', JSON.stringify(result.metafile, null, 2) + '\n');
await copyFile('docs/third-party-ui-notices/THIRD-PARTY-UI-LICENSES.txt', 'dist/assets/vendor/THIRD-PARTY-UI-LICENSES.txt');
console.log('本地关系图引擎已构建；无需外部CDN。');
