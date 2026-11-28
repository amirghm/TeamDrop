import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const SERVER = `http://127.0.0.1:${process.env.TD_PORT ?? 4317}`;
// Dev only: inject the per-launch token the same way the server does for the built client.
const token = () => ({
  name: 'td-token',
  apply: 'serve',                  // a build must not carry an empty token tag (the server injects the real one)
  transformIndexHtml: (html) => html
    .replace('</head>', `<meta name="td-token" content="${process.env.TD_TOKEN ?? ''}"></head>`),
});

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), token()],
  define: { __TEAMDROP_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version) },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.TD_CLIENT_PORT ?? 5173),
    strictPort: true,
    proxy: { '/api': { target: SERVER, changeOrigin: true }, '/ws': { target: SERVER.replace('http', 'ws'), ws: true, changeOrigin: true } },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
