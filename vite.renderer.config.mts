import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { APP_CHUNK, appModules, preloadApp } from './scripts/app-chunks.mts';
import { clientLicenses } from './scripts/client-licenses.mts';
import { pdfjsAssets } from './scripts/pdfjs-assets.mts';

/** Intercept only Pierre's `import { bundledLanguages } from "shiki"` so Vite
 *  emits the curated Git-client grammars instead of every TextMate language. */
function pierreBundledLanguages(): Plugin {
  const shim = path.resolve(import.meta.dirname, 'src/renderer/lib/pierre-shiki.ts');
  return {
    name: 'pierre-bundled-languages',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id !== 'shiki' || !importer) return;
      const normalized = importer.replaceAll('\\', '/');
      if (normalized.includes('@pierre/diffs/')) return shim;
    },
  };
}

/** A fingerprint of the file icons, added to their addresses so the server can let browsers keep them for good. */
function iconsVersion(): string {
  const folder = path.resolve(import.meta.dirname, 'public/vscode-icons');
  const hash = createHash('sha256');
  for (const name of readdirSync(folder).sort()) hash.update(name).update(readFileSync(path.join(folder, name)));
  return hash.digest('hex').slice(0, 12);
}

const opensWithApp = appModules();

export default defineConfig({
  define: { __OPENTIG_ICONS_VERSION__: JSON.stringify(iconsVersion()) },
  plugins: [react(), tailwindcss(), pierreBundledLanguages(), pdfjsAssets(), clientLicenses(), preloadApp()],
  publicDir: path.resolve(import.meta.dirname, 'public'),
  worker: { format: 'es' },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src/renderer'),
      '@shared': path.resolve(import.meta.dirname, 'src/shared'),
    },
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](?:react-dom|react[\\/])/, priority: 1 },
            { name: 'tanstack', test: /@tanstack[\\/]/, priority: 1 },
            { name: 'base-ui', test: /@base-ui[\\/]/, priority: 1 },
            // A few hundred bytes each: on their own, every one of them is a request.
            { name: 'icons', test: /@tabler[\\/]icons-react[\\/]/, priority: 1, includeDependenciesRecursively: false },
            // Its dependencies stay where they are: the page needs some of them before the app.
            { name: (id, graph) => opensWithApp(id, graph) ? APP_CHUNK : null, includeDependenciesRecursively: false },
          ],
        },
      },
    },
  },
});
