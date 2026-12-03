import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// Load environment variables from the monorepo root .env. `quiet` drops the banner
// dotenv prints on every load.
config({ path: '../../.env', quiet: true });

// The Cambray schema in src/schema is applied by packages/db/cambray, not by ./drizzle, and
// the snapshots here do not hold it: a generated migration would CREATE every Cambray table
// and ADD every Cambray column again, and fail on a live database. Cambray changes are written
// by hand in packages/db/cambray (docs/cambray/upgrade-v1.13.md, section 2).
if (process.argv.includes('generate') && process.env.CAMBRAY_GENERATE !== '1') {
  throw new Error(
    'db:generate is off in the Cambray build: write the migration in packages/db/cambray. ' +
      'Set CAMBRAY_GENERATE=1 only to generate an upstream migration, then delete every ' +
      'Cambray statement from it.',
  );
}

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
