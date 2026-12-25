import { loadConfig, llmConfigured } from './config.ts';
import { start } from './app.ts';

const config = loadConfig();
const app = await start(config);
console.log(`Krikbuzz Live on http://localhost:${app.port}  (LLM ${llmConfigured(config) ? config.LLM_PROVIDER : 'not configured'})`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.stop().then(() => process.exit(0)));
}
