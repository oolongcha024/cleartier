import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { productionGuard } from './scripts/vite-production-guard.ts';
import tauriConfig from './src-tauri/tauri.conf.json' with { type: 'json' };

const devUrl = new URL(tauriConfig.build.devUrl);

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
