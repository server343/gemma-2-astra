import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Remove only this project's generated output, including obsolete routing rules.
await rm(fileURLToPath(new URL('./dist/', import.meta.url)), { recursive: true, force: true });
await mkdir('dist/vendor', { recursive: true });
await cp('public', 'dist', { recursive: true });
await cp('node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'dist/vendor/markdown.js');
