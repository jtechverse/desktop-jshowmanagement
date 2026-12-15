import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../frontend/dist');
const dst = resolve(here, 'frontend/dist');

if (!existsSync(src)) {
  console.error('frontend/dist not found — run: npm --prefix ../frontend run build');
  process.exit(1);
}
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
console.log(`copied ${src} -> ${dst}`);
