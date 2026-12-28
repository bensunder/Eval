import { createHmac } from 'node:crypto';
import { seededRandom, weightedPick } from '../random.js';

export interface CustomerRow {
  customerId: string;
  name: string;
  email: string;
  phone: string;
  zip: string;
  birthYear: number;
  tier: 'Standard' | 'Plus' | 'Pro';
}
export interface OrderRow {
  orderId: string;
  customerId: string;
  total: number;
  channel: 'web' | 'app' | 'store';
}
export interface Dataset {
  customers: CustomerRow[];
  orders: OrderRow[];
}

const FIRST =
  'Ava Ben Cora Dev Elena Finn Grace Hugo Iris Jonah Kira Liam Mina Noah Orla Pete Quinn Rosa Sam Tara'.split(' ');
const LAST =
  'Adler Brooks Chen Diaz Evans Fox Garcia Hughes Ito Jones Khan Lopez Moss Nolan Ortiz Park Reed Shah Tran Wu'.split(
    ' ',
  );
const TIER_SPEND = { Standard: 60, Plus: 140, Pro: 320 } as const;

const pick = <T>(random: () => number, list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
const pad = (value: number, size: number) => String(value).padStart(size, '0');

/** Invented "production" records. No real person is in this file or in the output. */
export function sourceDataset(customerCount = 400, seed = 11): Dataset {
  const random = seededRandom(seed);
  const customers: CustomerRow[] = [];
  const orders: OrderRow[] = [];
  for (let i = 0; i < customerCount; i++) {
    const first = pick(random, FIRST);
    const last = pick(random, LAST);
    const tier = weightedPick(random, [
      ['Standard', 0.6],
      ['Plus', 0.28],
      ['Pro', 0.12],
    ] as const);
    const customerId = `C${pad(i + 1, 5)}`;
    customers.push({
      customerId,
      name: `${first} ${last}`,
      email: `${first}.${last}${i}@mail.example`.toLowerCase(),
      phone: `555-${pad(Math.floor(random() * 10000), 4)}`,
      zip: `8${pad(Math.floor(random() * 400), 4)}`,
      birthYear: 1950 + Math.floor(random() * 55),
      tier,
    });
    const orderCount = 1 + Math.floor(random() * (tier === 'Pro' ? 6 : 3));
    for (let n = 0; n < orderCount; n++) {
      const spread = Math.exp((random() + random() + random() - 1.5) * 0.9);
      orders.push({
        orderId: `O${pad(orders.length + 1, 6)}`,
        customerId,
        total: Math.round(TIER_SPEND[tier] * spread * 100) / 100,
        channel: weightedPick(random, [
          ['web', 0.55],
          ['app', 0.3],
          ['store', 0.15],
        ] as const),
      });
    }
  }
  return { customers, orders };
}

const DETECTORS: { kind: string; column: RegExp; value: RegExp }[] = [
  { kind: 'Name', column: /name/i, value: /^[A-Z][a-z]+ [A-Z][a-z]+$/ },
  { kind: 'Email', column: /mail/i, value: /^[^@\s]+@[^@\s]+\.\w+$/ },
  { kind: 'Phone', column: /phone|mobile/i, value: /^\d{3}-\d{4}$/ },
  { kind: 'Postcode', column: /zip|post/i, value: /^\d{5}$/ },
  { kind: 'Birth year', column: /birth|dob/i, value: /^(19|20)\d{2}$/ },
];

export interface SensitiveColumn {
  column: string;
  kind: string;
  matched: number;
}

/** Classifies by what the values look like, so a misnamed column is still caught. */
export function findSensitiveColumns(rows: CustomerRow[]): SensitiveColumn[] {
  const columns = Object.keys(rows[0] ?? {}) as (keyof CustomerRow)[];
  return columns.flatMap((column) => {
    const share = (pattern: RegExp) => rows.filter((row) => pattern.test(String(row[column]))).length / rows.length;
    const found = DETECTORS.map((detector) => ({ detector, matched: share(detector.value) }))
      .filter(({ detector, matched }) => matched > 0.8 || (matched > 0.3 && detector.column.test(column)))
      .sort((a, b) => b.matched - a.matched)[0];
    return found ? [{ column, kind: found.detector.kind, matched: found.matched }] : [];
  });
}

/** Keyed one-way pseudonym: the same input always maps to the same output, so joins keep working. */
const pseudonym = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');

export function maskDataset(source: Dataset, secret: string): Dataset {
  const idFor = (customerId: string) => `M${pseudonym(secret, customerId).slice(0, 12)}`;
  return {
    customers: source.customers.map((row) => {
      const digest = pseudonym(secret, row.customerId);
      const number = Number.parseInt(digest.slice(0, 8), 16);
      const first = FIRST[number % FIRST.length] as string;
      const last = LAST[Math.floor(number / 97) % LAST.length] as string;
      return {
        customerId: idFor(row.customerId),
        name: `${first} ${last}`,
        email: `user-${digest.slice(0, 10)}@test.invalid`,
        phone: `555-01${pad(number % 100, 2)}`,
        zip: `${row.zip.slice(0, 2)}000`,
        birthYear: Math.floor(row.birthYear / 10) * 10,
        tier: row.tier,
      };
    }),
    orders: source.orders.map((row) => ({ ...row, customerId: idFor(row.customerId) })),
  };
}

/** Samples learned distributions instead of copying rows. Spend stays conditional on tier. */
export function synthesize(source: Dataset, customerCount: number, seed = 29): Dataset {
  const random = seededRandom(seed);
  const tiers = tally(source.customers.map((row) => row.tier));
  const decades = tally(source.customers.map((row) => Math.floor(row.birthYear / 10) * 10));
  const channels = tally(source.orders.map((row) => row.channel));
  const tierOf = new Map(source.customers.map((row) => [row.customerId, row.tier]));
  const byTier = Map.groupBy(source.orders, (row) => tierOf.get(row.customerId) as CustomerRow['tier']);
  const orderCounts = Map.groupBy(
    [...Map.groupBy(source.orders, (row) => row.customerId)].map(([id, rows]) => ({
      tier: tierOf.get(id),
      n: rows.length,
    })),
    (entry) => entry.tier,
  );
  const quantiles = new Map(
    [...byTier].map(([tier, rows]) => [tier, rows.map((row) => row.total).sort((a, b) => a - b)]),
  );

  const result: Dataset = { customers: [], orders: [] };
  for (let i = 0; i < customerCount; i++) {
    const tier = weightedPick(random, tiers);
    const customerId = `S${pad(i + 1, 5)}`;
    result.customers.push({
      customerId,
      name: `${pick(random, FIRST)} ${pick(random, LAST)}`,
      email: `synthetic-${i + 1}@test.invalid`,
      phone: `555-01${pad(Math.floor(random() * 100), 2)}`,
      zip: '80000',
      birthYear: weightedPick(random, decades),
      tier,
    });
    const orderCount = pick(random, orderCounts.get(tier) ?? []).n;
    const totals = quantiles.get(tier) ?? [];
    for (let n = 0; n < orderCount; n++) {
      const position = random() * (totals.length - 1);
      const low = totals[Math.floor(position)] ?? 0;
      const high = totals[Math.ceil(position)] ?? low;
      const blended = (low + (high - low) * (position % 1)) * (0.97 + random() * 0.06);
      result.orders.push({
        orderId: `T${pad(result.orders.length + 1, 6)}`,
        customerId,
        total: Math.round(blended * 100) / 100,
        channel: weightedPick(random, channels),
      });
    }
  }
  return result;
}

function tally<T>(values: T[]): [T, number][] {
  return [...Map.groupBy(values, (value) => value)].map(([value, rows]) => [value, rows.length]);
}

export interface DataQuality {
  directIdentifiersCopied: number;
  orphanOrders: number;
  smallestGroup: number;
  peopleInSmallGroups: number;
  spendDistance: number;
  tierDistance: number;
}

export const SMALL_GROUP = 5;

export function measure(source: Dataset, output: Dataset): DataQuality {
  const identifiers = new Set(source.customers.flatMap((row) => [row.email, row.customerId]));
  const ids = new Set(output.customers.map((row) => row.customerId));
  const groups = [...Map.groupBy(output.customers, (row) => `${row.zip}|${row.birthYear}|${row.tier}`).values()].map(
    (g) => g.length,
  );
  return {
    directIdentifiersCopied: output.customers.filter(
      (row) => identifiers.has(row.email) || identifiers.has(row.customerId),
    ).length,
    orphanOrders: output.orders.filter((row) => !ids.has(row.customerId)).length,
    smallestGroup: Math.min(...groups),
    peopleInSmallGroups: groups.filter((size) => size < SMALL_GROUP).reduce((sum, size) => sum + size, 0),
    spendDistance: kolmogorovSmirnov(
      source.orders.map((row) => row.total),
      output.orders.map((row) => row.total),
    ),
    tierDistance: totalVariation(
      source.customers.map((row) => row.tier),
      output.customers.map((row) => row.tier),
    ),
  };
}

/** Largest gap between two cumulative distributions: 0 is identical, 1 is disjoint. */
export function kolmogorovSmirnov(a: number[], b: number[]): number {
  const left = [...a].sort((x, y) => x - y);
  const right = [...b].sort((x, y) => x - y);
  let i = 0;
  let j = 0;
  let gap = 0;
  while (i < left.length && j < right.length) {
    const value = Math.min(left[i] as number, right[j] as number);
    while (i < left.length && (left[i] as number) <= value) i += 1;
    while (j < right.length && (right[j] as number) <= value) j += 1;
    gap = Math.max(gap, Math.abs(i / left.length - j / right.length));
  }
  return gap;
}

function totalVariation(a: string[], b: string[]): number {
  const share = (values: string[], key: string) => values.filter((value) => value === key).length / values.length;
  return [...new Set([...a, ...b])].reduce((sum, key) => sum + Math.abs(share(a, key) - share(b, key)), 0) / 2;
}

export const toCsv = <T extends object>(rows: T[]): string => {
  const columns = Object.keys(rows[0] ?? {}) as (keyof T)[];
  const cell = (value: unknown) =>
    /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);
  return [columns.join(','), ...rows.map((row) => columns.map((column) => cell(row[column])).join(','))].join('\n');
};
