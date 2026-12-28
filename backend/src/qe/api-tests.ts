import { Ajv } from 'ajv';
import { SHOP_API_KEY, type ShopBuild, shopOpenApi } from './shop.js';

export interface ApiTest {
  name: string;
  technique: 'valid request' | 'missing field' | 'boundary' | 'wrong type' | 'unknown value' | 'security';
  path: string;
  body: Record<string, unknown>;
  withKey: boolean;
  expectedStatus: number;
}
export interface ApiTestResult extends ApiTest {
  passed: boolean;
  actualStatus: number;
  detail: string;
}

interface JsonSchema {
  type?: string;
  required?: readonly string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  enum?: readonly unknown[];
  minimum?: number;
  maximum?: number;
}
type Path = (string | number)[];

const ajv = new Ajv({ strict: false });

/** Derives tests from the API contract alone, so they stay complete when the contract changes. */
export function generateApiTests(): ApiTest[] {
  return Object.entries(shopOpenApi.paths).flatMap(([path, { post }]) => {
    const secured = post.security.length > 0;
    const success = Number(Object.keys(post.responses)[0]);
    const base = { path, withKey: secured };
    const label = post.operationId;
    const tests: ApiTest[] = [
      {
        ...base,
        name: `${label} accepts a valid request`,
        technique: 'valid request',
        body: post.example,
        expectedStatus: success,
      },
    ];
    if (secured) {
      tests.push({
        ...base,
        name: `${label} rejects a request without an API key`,
        technique: 'security',
        body: post.example,
        withKey: false,
        expectedStatus: 401,
      });
    }
    for (const mutation of mutations(post.requestSchema as unknown as JsonSchema, post.example, [])) {
      const expectedStatus = mutation.valid ? success : 400;
      tests.push({
        ...base,
        name: `${label} ${mutation.name}`,
        technique: mutation.technique,
        body: mutation.body,
        expectedStatus,
      });
    }
    return tests;
  });
}

interface Mutation {
  name: string;
  technique: ApiTest['technique'];
  body: Record<string, unknown>;
  valid: boolean;
}

function mutations(schema: JsonSchema, example: Record<string, unknown>, path: Path): Mutation[] {
  const field = path.filter((part) => typeof part === 'string').join('.');
  const change = (value: unknown) => withValue(example, path, value);
  const invalid = (name: string, technique: ApiTest['technique'], value: unknown): Mutation => ({
    name: `rejects ${field} ${name}`,
    technique,
    body: change(value),
    valid: false,
  });
  const found: Mutation[] = [];
  if (schema.type === 'integer') {
    if (schema.minimum !== undefined) {
      found.push({
        ...invalid('', 'boundary', schema.minimum),
        name: `accepts ${field} at the minimum (${schema.minimum})`,
        valid: true,
      });
      found.push(invalid(`below the minimum (${schema.minimum - 1})`, 'boundary', schema.minimum - 1));
      found.push(invalid('that is negative (-1)', 'boundary', -1));
    }
    if (schema.maximum !== undefined) {
      found.push({
        ...invalid('', 'boundary', schema.maximum),
        name: `accepts ${field} at the maximum (${schema.maximum})`,
        valid: true,
      });
      found.push(invalid(`above the maximum (${schema.maximum + 1})`, 'boundary', schema.maximum + 1));
    }
    found.push(invalid('sent as text', 'wrong type', 'two'));
  }
  if (schema.enum) found.push(invalid('that does not exist', 'unknown value', 'NOT-REAL'));
  for (const name of schema.required ?? []) {
    found.push({
      name: `rejects a request without ${[...path.filter((part) => typeof part === 'string'), name].join('.')}`,
      technique: 'missing field',
      body: withValue(example, [...path, name], undefined),
      valid: false,
    });
  }
  for (const [name, child] of Object.entries(schema.properties ?? {}))
    found.push(...mutations(child, example, [...path, name]));
  if (schema.items) found.push(...mutations(schema.items, example, [...path, 0]));
  return found;
}

function withValue(source: Record<string, unknown>, path: Path, value: unknown): Record<string, unknown> {
  const copy = structuredClone(source);
  let cursor = copy as Record<string | number, unknown>;
  for (const part of path.slice(0, -1)) cursor = cursor[part] as Record<string | number, unknown>;
  const last = path.at(-1);
  if (last === undefined) return copy;
  if (value === undefined) delete cursor[last];
  else cursor[last] = value;
  return copy;
}

export async function runApiTests(origin: string, build: ShopBuild, tests: ApiTest[]): Promise<ApiTestResult[]> {
  const results: ApiTestResult[] = [];
  for (const test of tests) {
    const response = await fetch(`${origin}/shop/${build}${test.path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(test.withKey ? { 'x-api-key': SHOP_API_KEY } : {}) },
      body: JSON.stringify(test.body),
    });
    const payload: unknown = await response.json();
    const statusMatches = response.status === test.expectedStatus;
    let detail = statusMatches
      ? `HTTP ${response.status}`
      : `Expected HTTP ${test.expectedStatus}, got ${response.status}`;
    let contractMatches = true;
    if (statusMatches && response.ok) {
      const operation = shopOpenApi.paths[test.path as keyof typeof shopOpenApi.paths].post;
      const schema = Object.values(operation.responses)[0] as object;
      contractMatches = ajv.validate(schema, payload);
      if (!contractMatches) detail = `Response breaks the contract: ${ajv.errorsText()}`;
    }
    results.push({ ...test, passed: statusMatches && contractMatches, actualStatus: response.status, detail });
  }
  return results;
}
