import path from 'node:path';
import type { HtmlTagDescriptor, Plugin } from 'vite';

interface ModuleGraph { getModuleInfo(id: string): { readonly importedIds: readonly string[] } | null }

const source = (relative: string) => path.resolve(import.meta.dirname, '../src', relative).replaceAll('\\', '/');
const MAIN = source('renderer.tsx');
const APP = source('renderer/app/App.tsx');
const PAIRING = source('renderer/features/auth/PairingPage.tsx');
/** The file with the code the app opens with, beside those named after a library. */
export const APP_CHUNK = 'app-parts';

/** Every module that runs with `entries`, following static imports only. */
function modulesOf(graph: ModuleGraph, ...entries: string[]): Set<string> {
  const found = new Set<string>();
  const pending = entries;
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (found.has(id)) continue;
    found.add(id);
    pending.push(...(graph.getModuleInfo(id)?.importedIds ?? []));
  }
  return found;
}

/**
 * Tells the modules the app always opens with, leaving out those the page or
 * the pairing screen need without it. The features that arrive later share many
 * of them, so they would be split into dozens of files, one for each icon among
 * them, and a browser on another device would ask for them one by one.
 */
export function appModules(): (id: string, graph: ModuleGraph) => boolean {
  let app: Set<string> | undefined;
  return (id, graph) => {
    if (!app) {
      const before = modulesOf(graph, MAIN, PAIRING);
      app = new Set([...modulesOf(graph, APP)].filter((module) => !before.has(module) && !/\.css(?:$|\?)/.test(module)));
    }
    return app.has(id);
  };
}

/**
 * Names the app's files in the page. The page would otherwise ask for them only
 * once its own code has arrived and run, a whole round trip later.
 */
export function preloadApp(): Plugin {
  return {
    name: 'preload-app',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        if (!bundle) return html;
        const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
        const app = chunks.find((chunk) => chunk.moduleIds.some((id) => id.replaceAll('\\', '/') === APP));
        if (!app) throw new Error('The build has no file for the app to preload.');
        const files = [app.fileName, ...app.imports].filter((file) => !html.includes(file));
        const styles = [...new Set([app, ...chunks.filter((chunk) => files.includes(chunk.fileName))].flatMap((chunk) => [...chunk.viteMetadata?.importedCss ?? []]))].filter((file) => !html.includes(file));
        return [
          ...files.map((file): HtmlTagDescriptor => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` }, injectTo: 'head' })),
          ...styles.map((file): HtmlTagDescriptor => ({ tag: 'link', attrs: { rel: 'preload', as: 'style', crossorigin: true, href: `/${file}` }, injectTo: 'head' })),
        ];
      },
    },
  };
}
