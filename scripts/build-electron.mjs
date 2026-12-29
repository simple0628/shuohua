import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'uiohook-napi', 'ws'],
};

await Promise.all([
  esbuild.build({
    ...shared,
    entryPoints: [path.join(rootDir, 'src/main/index.ts')],
    outfile: path.join(rootDir, 'dist-electron/main/index.js'),
  }),
  esbuild.build({
    ...shared,
    entryPoints: [path.join(rootDir, 'src/preload/index.ts')],
    outfile: path.join(rootDir, 'dist-electron/preload/index.js'),
  }),
]);

console.log('[shuohua] Electron main & preload built successfully.');
