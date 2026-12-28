import { resolve } from 'node:path';
import { z } from 'zod';

const blankIsUnset = (value: unknown) => (value === '' ? undefined : value);

const EnvSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(8095),
    HOST: z.string().default('0.0.0.0'),
    DATA_DIR: z.string().default('./data'),
    DEMO_USER: z.string().default('demo'),
    DEMO_PASSWORD: z.preprocess(blankIsUnset, z.string().min(8).optional()),
    GATEWAY_URL: z.preprocess(blankIsUnset, z.url().optional()),
    GATEWAY_KEY: z.preprocess(blankIsUnset, z.string().optional()),
    GATEWAY_KEY_HEADER: z.string().default('api-key'),
    MODEL_AGENT: z.string().default('gpt-4o-mini'),
    MODEL_JUDGE: z.string().default('gpt-4o'),
    PRICE_INPUT_PER_M: z.coerce.number().nonnegative().default(2.5),
    PRICE_OUTPUT_PER_M: z.coerce.number().nonnegative().default(10),
    DAILY_BUDGET_USD: z.coerce.number().positive().default(5),
    MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(4000).default(600),
    /** Newer reasoning models only accept max_completion_tokens. */
    MAX_TOKENS_FIELD: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
    CHROMIUM_PATH: z.preprocess(blankIsUnset, z.string().optional()),
  })
  .refine((env) => !env.GATEWAY_URL || env.GATEWAY_KEY, {
    message: 'GATEWAY_KEY is required when GATEWAY_URL is set',
  });

export type Config = z.infer<typeof EnvSchema>;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => EnvSchema.parse(env);

export const datasetsDir = resolve(import.meta.dirname, '../datasets');
