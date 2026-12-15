import { defineConfig, normalizePath, type Plugin } from 'vite';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';

const require = createRequire(import.meta.url);
const upstreamSrc = resolve(__dirname, 'src/upstream');
const rhwpCore = normalizePath(require.resolve('@rhwp/core/rhwp.js'));
const rhwpCoreDir = dirname(rhwpCore);
const rhwpWasm = normalizePath(resolve(rhwpCoreDir, 'rhwp_bg.wasm'));
const fontAssetsDir = resolve(__dirname, 'assets/fonts');

/** /fonts/*.woff2 를 assets/fonts/ 에서 직접 서빙하고, 빌드 시 출력 폴더(기본 dist/)의 fonts/ 로 복사한다. */
function fontAssets(): Plugin {
  // --outDir 로 다른 곳에 빌드해도(크롬 확장프로그램 내장 빌드) 글꼴이 따라가게 실제 출력 폴더를 쓴다.
  let buildOutDir = resolve(__dirname, 'dist');
  return {
    name: 'font-assets',
    configResolved(config) {
      buildOutDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/fonts', (req, res, next) => {
        const fontName = basename(decodePath(req.url?.split('?')[0] ?? ''));
        if (!fontName.endsWith('.woff2')) {
          next();
          return;
        }
        const fontPath = resolve(fontAssetsDir, fontName);
        if (!existsSync(fontPath)) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'font/woff2');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        createReadStream(fontPath).pipe(res);
      });
    },
    closeBundle() {
      const outDir = resolve(buildOutDir, 'fonts');
      mkdirSync(outDir, { recursive: true });
      for (const fileName of readdirSync(fontAssetsDir)) {
        const source = resolve(fontAssetsDir, fileName);
        if (!fileName.endsWith('.woff2') || !statSync(source).isFile()) continue;
        copyFileSync(source, resolve(outDir, fileName));
      }
    },
  };
}

/** 엔진(@rhwp/core) 안에 든 제3자 글꼴·코드의 라이선스 고지를 배포본의 licenses/rhwp/ 로 함께 내보낸다. */
function engineNotices(): Plugin {
  let buildOutDir = resolve(__dirname, 'dist');
  return {
    name: 'engine-notices',
    apply: 'build',
    configResolved(config) {
      buildOutDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const target = resolve(buildOutDir, 'licenses/rhwp');
      mkdirSync(target, { recursive: true });
      copyFileSync(resolve(rhwpCoreDir, 'LICENSE'), resolve(target, 'LICENSE'));
      const notices = resolve(rhwpCoreDir, 'notices');
      if (existsSync(notices)) cpSync(notices, resolve(target, 'notices'), { recursive: true });
    },
  };
}

function decodePath(path: string): string {
  try { return decodeURIComponent(path); } catch { return ''; }
}

export default defineConfig({
  base: './',
  plugins: [fontAssets(), engineNotices()],
  // 엔진 파일의 크기 — 받는 동안 「몇 % 받았는지」 보여 주는 데 쓴다 (template-loader.ts).
  define: { __RHWP_WASM_BYTES__: String(statSync(rhwpWasm).size) },
  build: {
    // 화면이 셋이다 — 교사용(index.html), 학부모가 휴대전화로 여는 확인·서명 화면(sign.html, 한글 엔진 없이 가볍게),
    // 쓰는 법과 작동 원리를 보여 주는 소개 화면(about.html, 역시 엔진 없이).
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        sign: resolve(__dirname, 'sign.html'),
        about: resolve(__dirname, 'about.html'),
      },
    },
  },
  resolve: {
    alias: [
      { find: '@wasm/rhwp.js', replacement: rhwpCore },
      // 엔진 파일의 주소만 얻을 때 쓴다 (`@wasm/rhwp_bg.wasm?url`). 뒤에 ?url 이 붙으므로 정규식으로 맞춘다.
      { find: /^@wasm\/rhwp_bg\.wasm/, replacement: rhwpWasm },
      { find: '@upstream', replacement: upstreamSrc },
      { find: '@', replacement: upstreamSrc },
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 7720,
    fs: {
      allow: [__dirname, rhwpCoreDir, fontAssetsDir],
    },
  },
});
