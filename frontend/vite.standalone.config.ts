import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function inlineSingleFilePlugin(outHtmlPath: string): Plugin {
  return {
    name: 'carelens-inline-single-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      let html = '';
      let htmlKey = '';
      const cssChunks: string[] = [];
      const jsChunks: string[] = [];

      for (const [fileName, asset] of Object.entries(bundle)) {
        if (asset.type === 'asset' && fileName.endsWith('.html')) {
          html = String(asset.source);
          htmlKey = fileName;
        } else if (asset.type === 'asset' && fileName.endsWith('.css')) {
          cssChunks.push(String(asset.source));
        } else if (asset.type === 'chunk' && asset.isEntry) {
          jsChunks.push(asset.code);
        }
      }

      if (!html || !htmlKey) return;

      // Strip external module/stylesheet tags emitted by Vite
      html = html.replace(/<script\b[^>]*\bsrc=["'][^"']+["'][^>]*><\/script>\s*/gi, '');
      html = html.replace(/<link\b[^>]*\brel=["'](?:stylesheet|modulepreload)["'][^>]*>\s*/gi, '');

      const combinedCss = cssChunks.join('\n').replace(/<\/style/gi, '<\\/style');
      const combinedJs = jsChunks.join('\n').replace(/<\/script/gi, '<\\/script');

      // Use replacer functions so '$' sequences in JS/CSS are never interpreted
      html = html.replace('</head>', () => `  <style>\n${combinedCss}\n</style>\n  </head>`);
      html = html.replace('</body>', () => `  <script>\n${combinedJs}\n</script>\n  </body>`);

      fs.mkdirSync(path.dirname(outHtmlPath), { recursive: true });
      fs.writeFileSync(outHtmlPath, html, 'utf-8');

      // Update emitted HTML asset in dist as well
      const htmlAsset = bundle[htmlKey];
      if (htmlAsset && htmlAsset.type === 'asset') {
        htmlAsset.source = html;
      }
      console.log(
        `\n[carelens-singlefile] Wrote standalone full app -> ${outHtmlPath} (${(
          Buffer.byteLength(html, 'utf-8') / 1024
        ).toFixed(1)} KB)`
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    inlineSingleFilePlugin(path.resolve(__dirname, '../index.html')),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'bundle.js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
