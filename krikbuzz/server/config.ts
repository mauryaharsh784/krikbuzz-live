import { z } from 'zod';

const bool = (fallback: 'true' | 'false') => z.enum(['true', 'false']).default(fallback).transform((v) => v === 'true');
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().optional(),
  REDIS_CHANNEL_PREFIX: z.string().default('krikbuzz'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(12, 'ADMIN_PASSWORD must be at least 12 characters').optional(),
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  SIMULATOR_ENABLED: bool('true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(3000).default(2500),
  OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(20),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  LLM_PROVIDER: z.enum(['gemini', 'groq', 'openrouter']).optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_BASE_URL: z.string().url().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(100).max(25_000).default(8000),
  MODERATION_FAIL_MODE: z.enum(['closed', 'rules']).default('closed'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@example.com'),
}).superRefine((c, ctx) => {
  const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  const together = (names: (keyof typeof c)[]) => {
    if (names.some((n) => c[n]) && !names.every((n) => c[n])) fail(names.find((n) => !c[n])!, `set ${names.join(', ')} together, or leave all of them empty`);
  };
  together(['LLM_PROVIDER', 'LLM_API_KEY', 'LLM_MODEL']);
  together(['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']);
  together(['ADMIN_EMAIL', 'ADMIN_PASSWORD']);
  // The simulator and migrations hold session advisory locks, which a transaction pooler silently breaks.
  if (/@[^/]*-pooler\./.test(c.DATABASE_URL)) fail('DATABASE_URL', 'use the direct connection string, not the "-pooler" host');
  if (c.NODE_ENV !== 'production') return;
  if (c.MODERATION_FAIL_MODE !== 'closed') fail('MODERATION_FAIL_MODE', 'must be "closed" in production');
  if (/paste_your|change_?me|your_generated/i.test(c.JWT_SECRET)) fail('JWT_SECRET', 'replace the example value with a generated secret');
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Empty values (as in a copied .env.example) mean "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    throw new Error('Invalid environment:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
  }
  return parsed.data;
}

export const llmConfigured = (c: Config): boolean => Boolean(c.LLM_PROVIDER && c.LLM_API_KEY && c.LLM_MODEL);
