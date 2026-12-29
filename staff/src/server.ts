import pg from 'pg';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const c = loadConfig();
const pool = new pg.Pool({ connectionString: c.databaseUrl, max: 10, connectionTimeoutMillis: 3000, query_timeout: 3000 });
const app = buildApp(c, pool);
pool.on('error', (err) => app.log.error({ err }, 'idle database connection failed'));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  setTimeout(() => process.exit(0), 8000).unref();
  app.close().then(() => pool.end()).then(() => process.exit(0), () => process.exit(1));
});
await app.listen({ host: '0.0.0.0', port: c.port });
