import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Alias } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const buildTargetRaw = (process.env.SH_BUILD_TARGET || 'dev').trim().toLowerCase();
const buildTarget: 'esp32' | 'cloud' | 'dev' =
  buildTargetRaw === 'esp32' || buildTargetRaw === 'cloud' ? buildTargetRaw : 'dev';
const isEsp32Lite = buildTarget === 'esp32';
const simEnabled = buildTarget === 'dev';

const esp32Stub = path.resolve(__dirname, 'webapp/stubs/esp32Stubs.tsx');
const pwaStub = path.resolve(__dirname, 'webapp/stubs/pwaRegisterStub.ts');
const liveEngineStub = path.resolve(__dirname, 'webapp/engine/liveEngineStub.ts');

const aliases: Alias[] = [];
if (!simEnabled) {
  aliases.push(
    { find: path.resolve(__dirname, 'webapp/engine/heatingEngine.ts'), replacement: liveEngineStub },
    { find: path.resolve(__dirname, 'webapp/engine/heatingEngine'), replacement: liveEngineStub },
    { find: /^\.\/engine\/heatingEngine$/, replacement: liveEngineStub },
    { find: /^\.\.\/engine\/heatingEngine$/, replacement: liveEngineStub },
    { find: /^\.\.\/\.\.\/engine\/heatingEngine$/, replacement: liveEngineStub },
    { find: /^\.\/admin\/AdminSimTab$/, replacement: esp32Stub },
  );
}
if (isEsp32Lite) {
  aliases.push(
    { find: 'virtual:pwa-register', replacement: pwaStub },
    { find: /^\.\/components\/CloudShell$/, replacement: esp32Stub },
    { find: /^\.\/components\/AssistantDrawer$/, replacement: esp32Stub },
    { find: /^\.\/components\/UserGuideModal$/, replacement: esp32Stub },
    { find: /^\.\/AlgoAnalyticsView$/, replacement: esp32Stub },
  );
}

function computeUiVersion(): { uiVersion: string; uiCommit: string } {
  const inputs = 'webapp vite.config.ts package.json';
  const envVer = process.env.SH_UI_VERSION?.trim();
  let uiVersion = envVer || '26.00.00.00';
  let uiCommit = 'unknown';
  try {
    const head = execSync('git rev-parse --short=7 HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync(`git status --porcelain -- ${inputs}`, { encoding: 'utf8' }).trim();
    if (head) uiCommit = head + (dirty ? '-dirty' : '');

    if (!envVer) {
      const datesRaw = execSync(`git log HEAD --format=%cd --date=format:%y.%m.%d -- ${inputs}`, {
        encoding: 'utf8',
      }).trim();
      if (datesRaw) {
        const days = datesRaw.split(/\r?\n/);
        let count = 0;
        for (const day of days) {
          if (day !== days[0]) break;
          count++;
        }
        uiVersion = `${days[0]}.${String(count).padStart(2, '0')}`;
      }
    }
  } catch {
    // Fallback when git metadata is unavailable
  }
  return { uiVersion, uiCommit };
}

const { uiVersion, uiCommit } = computeUiVersion();

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(!isEsp32Lite
      ? [
          VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
      ],
      manifest: {
        id: './',
        name: 'SmartHome Heating',
        short_name: 'SmartHeat',
        description:
          'Control autonom încălzire în pardoseală multi-zonă cu algoritm TPI, telemetrie și protecții hidraulice.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        start_url: './',
        scope: './',
        icons: [
          {
            src: './pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
            devOptions: {
              enabled: true,
              type: 'module',
            },
          }),
        ]
      : []),
  ],
  resolve: {
    alias: aliases,
  },
  esbuild: {
    drop: buildTarget === 'dev' ? [] : ['debugger'],
    legalComments: 'none',
  },
  define: {
    __UI_VERSION__: JSON.stringify(uiVersion),
    __UI_COMMIT__: JSON.stringify(uiCommit),
    __BUILD_TARGET__: JSON.stringify(buildTarget),
    __IS_ESP32_LITE__: JSON.stringify(isEsp32Lite),
    __SIM_ENABLED__: JSON.stringify(simEnabled),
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
