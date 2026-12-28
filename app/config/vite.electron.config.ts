import path from 'node:path';
import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

const NODE_EXTERNALS = [
  'electron',
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

type ElectronTarget = 'main' | 'preload' | 'smoke';

const ENTRY_MAP: Record<ElectronTarget, string> = {
  main: 'app/electron/main.ts',
  preload: 'app/electron/preload.ts',
  smoke: 'app/electron/smoke.ts',
};

const rawTarget = (process.env.BEBOARD_ELECTRON_TARGET ?? 'main') as ElectronTarget;
const target: ElectronTarget = rawTarget in ENTRY_MAP ? rawTarget : 'main';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: path.resolve(process.cwd(), 'app/dist-electron'),
    emptyOutDir: target === 'main',
    target: 'node22',
    minify: false,
    sourcemap: false,
    lib: {
      entry: path.resolve(process.cwd(), ENTRY_MAP[target]),
      formats: ['cjs'],
      fileName: () => `${target}.cjs`,
    },
    rolldownOptions: {
      external: NODE_EXTERNALS,
    },
  },
});
