import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const root = dirname(fileURLToPath(import.meta.url));
process.chdir(root);
config({ path: ['.env.local', '.env'], quiet: true });

const prisma = join(root, 'node_modules', 'prisma', 'build', 'index.js');
const compiler = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
for (const args of [[prisma, 'generate'], [prisma, 'migrate', 'deploy'], [compiler, '-p', 'tsconfig.json']]) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

await import('./dist/index.js');
