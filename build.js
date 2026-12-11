import { cp, mkdir } from 'node:fs/promises';

await mkdir('dist/vendor', { recursive: true });
await cp('public', 'dist', { recursive: true });
await cp('node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'dist/vendor/markdown.js');
