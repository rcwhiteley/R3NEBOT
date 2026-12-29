import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

config({ path: ['.env.local', '.env'], quiet: true });

const pooled = process.env.DATABASE_URL;
const direct = process.env.DIRECT_URL ?? (pooled?.includes('pooled.db.prisma.io')
  ? pooled.replace('pooled.db.prisma.io', 'db.prisma.io')
  : pooled);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: direct ?? '' },
});
