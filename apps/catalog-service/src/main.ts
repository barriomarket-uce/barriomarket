import { pino } from 'pino';
import { loadConfig } from './config.js';
import { startService } from './service.js';

/** The pod waits 10 s before SIGTERM and has 45 in total (infra/helm/bm-service). */
const SHUTDOWN_TIMEOUT_MS = 20_000;

const log = pino({
  base: { service: 'catalog-service' },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (level) => ({ level: level.toUpperCase() }) },
});

try {
  const config = loadConfig(process.env);
  log.level = config.logLevel;
  const service = await startService(config, log);
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    await service.stop(SHUTDOWN_TIMEOUT_MS);
    log.info('stopped');
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void stop(signal));
} catch (error) {
  log.fatal({ reason: error instanceof Error ? error.message : String(error) }, 'catalog-service did not start');
  process.exit(1);
}
