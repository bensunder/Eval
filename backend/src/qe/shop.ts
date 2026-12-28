import { Ajv, type ErrorObject } from 'ajv';
import type { FastifyInstance } from 'fastify';

/** The application under test: a small shop in three builds. */
export const SHOP_BUILDS = {
  classic: { label: 'Current shop', redesigned: false, defects: false },
  redesign: { label: 'Redesigned shop', redesigned: true, defects: false },
  broken: { label: 'Redesigned shop with two real bugs', redesigned: true, defects: true },
} as const;
export type ShopBuild = keyof typeof SHOP_BUILDS;
export const isShopBuild = (value: string): value is ShopBuild => Object.hasOwn(SHOP_BUILDS, value);

export const PRODUCTS = [
  { sku: 'TENT-2P', name: 'Ridge 2P tent', price: 389 },
  { sku: 'JKT-SUM', name: 'Summit jacket', price: 240 },
  { sku: 'SOCK-3', name: 'Trail socks', price: 18 },
  { sku: 'MUG-01', name: 'Camp mug', price: 14 },
] as const;

/** Public sandbox key for the demo shop. It protects nothing. */
export const SHOP_API_KEY = 'shop-sandbox-key';

const itemsSchema = {
  type: 'array',
  minItems: 1,
  items: {
    type: 'object',
    required: ['sku', 'quantity'],
    additionalProperties: false,
    properties: {
      sku: { type: 'string', enum: PRODUCTS.map((product) => product.sku) },
      quantity: { type: 'integer', minimum: 1, maximum: 20 },
    },
  },
} as const;
const quoteBody = {
  type: 'object',
  required: ['items'],
  additionalProperties: false,
  properties: { items: itemsSchema, coupon: { type: 'string', maxLength: 20 } },
} as const;
const orderBody = {
  type: 'object',
  required: ['items', 'email'],
  additionalProperties: false,
  properties: {
    items: itemsSchema,
    coupon: { type: 'string', maxLength: 20 },
    email: { type: 'string', minLength: 5 },
  },
} as const;
const quoteResponse = {
  type: 'object',
  required: ['subtotal', 'discount', 'shipping', 'total'],
  properties: {
    subtotal: { type: 'number', minimum: 0 },
    discount: { type: 'number', minimum: 0 },
    shipping: { type: 'number', minimum: 0 },
    total: { type: 'number', minimum: 0 },
  },
} as const;
const orderResponse = {
  type: 'object',
  required: ['orderId', 'total'],
  properties: { orderId: { type: 'string' }, total: { type: 'number', minimum: 0 } },
} as const;

export const shopOpenApi = {
  openapi: '3.1.0',
  info: { title: 'Harbor and Pine shop API', version: '1.0.0' },
  paths: {
    '/api/quote': {
      post: {
        operationId: 'createQuote',
        security: [] as { apiKey: string[] }[],
        example: { items: [{ sku: 'JKT-SUM', quantity: 1 }], coupon: 'TRAIL10' } as Record<string, unknown>,
        requestSchema: quoteBody,
        responses: { 200: quoteResponse },
      },
    },
    '/api/orders': {
      post: {
        operationId: 'createOrder',
        security: [{ apiKey: [] }] as { apiKey: string[] }[],
        example: { items: [{ sku: 'SOCK-3', quantity: 2 }], email: 'test@example.com' } as Record<string, unknown>,
        requestSchema: orderBody,
        responses: { 201: orderResponse },
      },
    },
  },
} as const;

interface QuoteRequest {
  items: { sku: string; quantity: number }[];
  coupon?: string;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function quote(build: ShopBuild, request: QuoteRequest) {
  const subtotal = request.items.reduce((sum, item) => {
    const price = PRODUCTS.find((product) => product.sku === item.sku)?.price ?? 0;
    return sum + price * item.quantity;
  }, 0);
  const couponApplies = request.coupon?.toUpperCase() === 'TRAIL10';
  // Seeded bug 1 (broken build): the coupon is applied twice.
  const rate = couponApplies ? (SHOP_BUILDS[build].defects ? 0.2 : 0.1) : 0;
  const discount = round(subtotal * rate);
  const shipping = subtotal === 0 || subtotal - discount > 75 ? 0 : 6.95;
  return { subtotal: round(subtotal), discount, shipping, total: round(subtotal - discount + shipping) };
}

const ajv = new Ajv({ strict: false });
const validQuote = ajv.compile<QuoteRequest>(quoteBody);
const validOrder = ajv.compile<QuoteRequest & { email: string }>(orderBody);

/** Seeded bug 2 (broken build): the quantity minimum is not enforced. */
const ignoresMinimum = (build: ShopBuild, errors: ErrorObject[] | null | undefined) =>
  SHOP_BUILDS[build].defects && (errors ?? []).every((error) => error.keyword === 'minimum');

export function registerShop(app: FastifyInstance): void {
  app.get<{ Params: { build: string } }>('/shop/:build/', async (request, reply) => {
    if (!isShopBuild(request.params.build)) return reply.code(404).send({ error: 'Unknown shop build' });
    return reply.type('text/html').send(shopPage(request.params.build));
  });
  app.post<{ Params: { build: string } }>('/shop/:build/api/quote', async (request, reply) => {
    const { build } = request.params;
    if (!isShopBuild(build)) return reply.code(404).send({ error: 'Unknown shop build' });
    if (!validQuote(request.body) && !ignoresMinimum(build, validQuote.errors)) {
      return reply.code(400).send({ error: ajv.errorsText(validQuote.errors) });
    }
    return quote(build, request.body as QuoteRequest);
  });
  app.post<{ Params: { build: string } }>('/shop/:build/api/orders', async (request, reply) => {
    const { build } = request.params;
    if (!isShopBuild(build)) return reply.code(404).send({ error: 'Unknown shop build' });
    if (request.headers['x-api-key'] !== SHOP_API_KEY) return reply.code(401).send({ error: 'API key required' });
    if (!validOrder(request.body) && !ignoresMinimum(build, validOrder.errors)) {
      return reply.code(400).send({ error: ajv.errorsText(validOrder.errors) });
    }
    const { total } = quote(build, request.body as QuoteRequest);
    return reply.code(201).send({ orderId: `WEB-${Date.now().toString(36).toUpperCase()}`, total });
  });
}

/** Every id, label and layout detail that the redesign changed. */
const CLASSIC = {
  cart: 'Cart',
  add: 'Add to cart',
  addId: 'add',
  search: 'Search products',
  searchId: 'search-input',
  searchGo: 'Search',
  searchGoId: 'search-button',
  coupon: 'Coupon code',
  couponId: 'coupon-input',
  apply: 'Apply',
  applyId: 'coupon-apply',
  total: 'Total',
  totalId: 'cart-total',
  discount: 'Discount',
  discountId: 'cart-discount',
  email: 'Email',
  emailId: 'checkout-email',
  order: 'Place order',
  orderId: 'checkout-submit',
  message: 'Order message',
  messageId: 'order-message',
};
const REDESIGN: typeof CLASSIC = {
  cart: 'Bag',
  add: 'Add to bag',
  addId: 'bag-add',
  search: 'Find products',
  searchId: 'finder',
  searchGo: 'Search',
  searchGoId: 'finder-go',
  coupon: 'Promo code',
  couponId: 'promo-field',
  apply: 'Apply code',
  applyId: 'promo-go',
  total: 'Bag total',
  totalId: 'summary-total',
  discount: 'Discount',
  discountId: 'summary-savings',
  email: 'Email address',
  emailId: 'buyer-email',
  order: 'Place your order',
  orderId: 'buy-now',
  message: 'Order message',
  messageId: 'buy-status',
};

function shopPage(build: ShopBuild): string {
  const { redesigned } = SHOP_BUILDS[build];
  const t = redesigned ? REDESIGN : CLASSIC;
  const accent = redesigned ? '#7a3b1d' : '#1f5e4a';
  const cards = PRODUCTS.map(
    (
      product,
    ) => `<li data-name="${product.name.toLowerCase()}"><h3>${product.name}</h3><p>$${product.price.toFixed(2)}</p>
      <button type="button" data-testid="${t.addId}-${product.sku.toLowerCase()}" data-sku="${product.sku}"
        aria-label="${t.add.replace(' to ', ` ${product.name} to `)}">${t.add}</button></li>`,
  ).join('');
  const field = (label: string, id: string, type = 'text') =>
    `<label>${label}<input type="${type}" data-testid="${id}" aria-label="${label}"></label>`;
  const button = (label: string, id: string) => `<button type="button" data-testid="${id}">${label}</button>`;
  const cart = `<section aria-label="${t.cart}"><h2>${t.cart}</h2><ul id="lines"></ul>
    <div class="row">${field(t.coupon, t.couponId)}${button(t.apply, t.applyId)}</div>
    <p>${t.discount} <output data-testid="${t.discountId}" aria-label="${t.discount}">$0.00</output></p>
    <p class="total">${t.total} <output data-testid="${t.totalId}" aria-label="${t.total}">$0.00</output></p>
    <div class="row">${field(t.email, t.emailId, 'email')}${button(t.order, t.orderId)}</div>
    <p role="status" data-testid="${t.messageId}" aria-label="${t.message}"></p></section>`;
  const products = `<section aria-label="Products"><h2>Products</h2>
    <div class="row">${field(t.search, t.searchId)}${button(t.searchGo, t.searchGoId)}</div><ul id="products">${cards}</ul></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbor and Pine</title><style>
    body{font:16px/1.45 system-ui,sans-serif;margin:0;color:#1d2320;background:#fff}header{background:${accent};color:#fff;padding:14px 28px;font-weight:700;font-size:20px}
    main{display:grid;grid-template-columns:${redesigned ? '1fr 1.5fr' : '1.5fr 1fr'};gap:32px;padding:24px 28px}ul{list-style:none;padding:0;margin:12px 0}
    #products{display:grid;grid-template-columns:1fr 1fr;gap:12px}#products li{border:1px solid #d5dbd7;padding:14px}h3,#products p{margin:0 0 8px}h2{margin:0 0 12px}
    li[hidden]{display:none}label{display:grid;font-size:14px;gap:4px;flex:1}input{font:inherit;padding:7px;border:1px solid #8b958f;min-width:0;width:100%;box-sizing:border-box}
    button{font:inherit;background:${accent};color:#fff;border:0;padding:8px 14px;border-radius:${redesigned ? '20px' : '3px'};white-space:nowrap}.row{display:flex;gap:8px;align-items:end;margin:12px 0}.total{font-size:22px;font-weight:700}
  </style></head><body><header>Harbor and Pine</header><main>${redesigned ? cart + products : products + cart}</main><script>
    const cart=new Map(),el=(id)=>document.querySelector('[data-testid="'+id+'"]');let coupon='';
    const money=(v)=>'$'+v.toFixed(2),items=()=>[...cart].map(([sku,quantity])=>({sku,quantity}));
    const post=(path,body,headers={})=>fetch(path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
    const body=()=>({items:items(),...(coupon?{coupon}:{})});
    async function refresh(){const list=document.getElementById('lines');list.replaceChildren(...items().map((line)=>{const li=document.createElement('li');li.textContent=line.quantity+' × '+line.sku;return li}));
      if(!cart.size)return;const quote=await(await post('api/quote',body())).json();el('${t.totalId}').textContent=money(quote.total);el('${t.discountId}').textContent=money(quote.discount)}
    document.querySelectorAll('[data-sku]').forEach((b)=>b.addEventListener('click',()=>{cart.set(b.dataset.sku,(cart.get(b.dataset.sku)||0)+1);refresh()}));
    el('${t.applyId}').addEventListener('click',()=>{coupon=el('${t.couponId}').value.trim();refresh()});
    el('${t.searchGoId}').addEventListener('click',()=>{const q=el('${t.searchId}').value.toLowerCase();document.querySelectorAll('#products li').forEach((li)=>{li.hidden=!li.dataset.name.includes(q)})});
    el('${t.orderId}').addEventListener('click',async()=>{const r=await post('api/orders',{...body(),email:el('${t.emailId}').value},{'x-api-key':'${SHOP_API_KEY}'});
      el('${t.messageId}').textContent=r.ok?'Thanks, your order is placed.':'Check your ${t.cart.toLowerCase()} and email, then try again.'});
  </script></body></html>`;
}
