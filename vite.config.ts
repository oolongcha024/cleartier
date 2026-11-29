import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tauriConfig from './src-tauri/tauri.conf.json' with { type: 'json' };

const root = fileURLToPath(new URL('./', import.meta.url)).replaceAll('\\', '/');
const devUrl = new URL(tauriConfig.build.devUrl);

/** Fail production builds if any development module survives tree shaking. */
export function productionGuard(): Plugin {
  return {
    name: 'cleartier-production-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of Object.keys(output.modules)) {
          const normalized = id.replaceAll('\\', '/');
          if (normalized.startsWith(`${root}dev/`) || normalized.startsWith(`${root}tests/`))
            this.error(`Development module included in production: ${id}`);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), productionGuard()],
  clearScreen: false,
  server: {
    host: devUrl.hostname,
    port: Number(devUrl.port),
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/.cache/**', '**/artifacts/**'],
    },
  },
  preview: {
    host: devUrl.hostname,
    port: 4174,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
    minify: process.env.TAURI_ENV_DEBUG === 'true' ? false : 'oxc',
    sourcemap: process.env.TAURI_ENV_DEBUG === 'true',
  },
});
