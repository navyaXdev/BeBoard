// @ts-expect-error Node built-ins are available in Vite runtime without @types/node
import fs from 'node:fs';
// @ts-expect-error Node built-ins are available in Vite runtime without @types/node
import path from 'node:path';
import type { Connect, Plugin, ResolvedConfig } from 'vite';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const PDFJS_ALLOWED_FOLDERS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const;

const MIME_BY_EXT: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.mjs': 'application/javascript',
  '.js': 'application/javascript',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.icc': 'application/vnd.iccprofile',
  '.txt': 'text/plain',
  '.json': 'application/json',
};

interface PdfjsAssetEntry {
  fullPath: string;
  contentType: string;
  folder: string;
  relPath: string;
}

function buildPdfjsAssetIndex(pkgRoot: string): Map<string, PdfjsAssetEntry> {
  const assets = new Map<string, PdfjsAssetEntry>();

  for (const folder of PDFJS_ALLOWED_FOLDERS) {
    const folderDir = path.resolve(pkgRoot, folder);
    if (!fs.existsSync(folderDir)) continue;

    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }) as Array<{
        name: string;
        isDirectory: () => boolean;
        isFile: () => boolean;
      }>;
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
        } else if (entry.isFile()) {
          const relPosix = path.relative(folderDir, abs).split(path.sep).join('/');
          const routeKey = `${folder}/${relPosix}`;
          const ext = path.extname(entry.name).toLowerCase();
          assets.set(routeKey, {
            fullPath: abs,
            contentType: MIME_BY_EXT[ext] ?? 'application/octet-stream',
            folder,
            relPath: relPosix,
          });
        }
      }
    };
    walk(folderDir);
  }

  return assets;
}

function pdfjsLocalAssetsPlugin(): Plugin {
  let assetIndex = new Map<string, PdfjsAssetEntry>();
  let resolvedConfig: ResolvedConfig | null = null;

  const normalizePrefix = (base: string) => {
    const cleanBase = base.endsWith('/') ? base : `${base}/`;
    return `${cleanBase}pdfjs/`;
  };

  const attachServeMiddleware = (middlewares: Connect.Server, prefix: string) => {
    middlewares.use((req, res, next) => {
      const rawUrl = (req as unknown as { url?: string }).url ?? '';
      const pathname = rawUrl.split('?')[0];
      if (!pathname.startsWith(prefix)) {
        next();
        return;
      }
      const key = pathname.slice(prefix.length);
      const entry = assetIndex.get(key);
      if (!entry) {
        next();
        return;
      }
      const data = fs.readFileSync(entry.fullPath);
      res.statusCode = 200;
      res.setHeader('Content-Type', entry.contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(data);
    });
  };

  return {
    name: 'beboard-pdfjs-local-assets',
    configResolved(cfg) {
      resolvedConfig = cfg;
      const pkgRoot = path.resolve(cfg.root, 'node_modules', 'pdfjs-dist');
      assetIndex = buildPdfjsAssetIndex(pkgRoot);
    },
    configureServer(server) {
      attachServeMiddleware(server.middlewares, normalizePrefix(server.config.base));
    },
    configurePreviewServer(server) {
      attachServeMiddleware(server.middlewares, normalizePrefix(server.config.base));
    },
    closeBundle() {
      if (!resolvedConfig) return;
      const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);
      for (const entry of assetIndex.values()) {
        const dest = path.join(outDir, 'pdfjs', entry.folder, entry.relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(entry.fullPath, dest);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsLocalAssetsPlugin()],
});
