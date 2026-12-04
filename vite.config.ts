import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function computeUiVersion(): { uiVersion: string; uiCommit: string } {
  const inputs = 'webapp vite.config.ts package.json';
  let uiVersion = '2.00.00.00';
  let uiCommit = 'unknown';
  try {
    const head = execSync('git rev-parse --short=7 HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync(`git status --porcelain -- ${inputs}`, { encoding: 'utf8' }).trim();
    if (head) uiCommit = head + (dirty ? '-dirty' : '');

    const datesRaw = execSync(`git log HEAD --format=%cd --date=format:%m.%d -- ${inputs}`, {
      encoding: 'utf8',
    }).trim();
    if (datesRaw) {
      const days = datesRaw.split(/\r?\n/);
      let count = 0;
      for (const day of days) {
        if (day !== days[0]) break;
        count++;
      }
      uiVersion = `2.${days[0]}.${String(count).padStart(2, '0')}`;
    }
  } catch {
    // Fallback when git metadata is unavailable
  }
  return { uiVersion, uiCommit };
}

const { uiVersion, uiCommit } = computeUiVersion();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __UI_VERSION__: JSON.stringify(uiVersion),
    __UI_COMMIT__: JSON.stringify(uiCommit),
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
