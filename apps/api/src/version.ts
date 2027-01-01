import { readFileSync } from 'node:fs';
import path from 'node:path';

// dist/index.js and src/version.ts both sit one level below apps/api, and the
// production image copies apps/api/package.json, so this resolves in both.
const manifest = path.resolve(import.meta.dirname, '../package.json');

/** The released version, from apps/api/package.json. */
export const VERSION: string = JSON.parse(readFileSync(manifest, 'utf8')).version;
