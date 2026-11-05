import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => resolve(import.meta.dirname, path);

/** Gives the service worker the exact list of files to keep for offline use. */
function precacheManifest(): Plugin {
  return {
    name: 'precache-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const worker = bundle['sw.js'];
      if (worker?.type !== 'chunk') this.error('The service worker was not built.');
      const files = Object.keys(bundle).filter((file) => file !== 'sw.js' && !file.endsWith('.woff'));
      const assets = ['./', ...files.filter((file) => file !== 'index.html'), 'manifest.webmanifest', 'icons/192.png', 'icons/512.png'];
      const buildId = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12);
      worker.code = worker.code
        .replace(/[`"']__PRECACHE_MANIFEST__[`"']/, JSON.stringify(assets))
        .replace('__BUILD_ID__', buildId);
    },
  };
}

export default defineConfig(({ mode }) => {
  const web = mode === 'web';
  return {
    plugins: [react(), ...(web ? [precacheManifest()] : [])],
    base: './',
    publicDir: web ? 'public-web' : 'public',
    build: {
      outDir: web ? 'dist-web' : 'dist',
      target: 'chrome116',
      rollupOptions: {
        input: (web
          ? { index: fromRoot('index.html'), sw: fromRoot('src/platforms/web/sw.ts') }
          : {
              sidepanel: fromRoot('sidepanel.html'),
              background: fromRoot('src/platforms/extension/background.ts'),
            }) as Record<string, string>,
        output: {
          entryFileNames: (chunk) =>
            ['background', 'sw'].includes(chunk.name) ? `${chunk.name}.js` : 'assets/[name]-[hash].js',
        },
      },
    },
    test: { include: ['tests/**/*.test.ts'], environment: 'node' },
  };
});
