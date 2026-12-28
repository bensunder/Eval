import type { PageElement, Step } from '../qe/plan.js';
import { similarity } from '../text.js';

/** Rule-based reading of common test phrasing. Anything it cannot map is reported, not guessed. */
export function planFromEnglish(input: Record<string, unknown>): unknown {
  const requirement = String(input.requirement);
  const elements = input.elements as PageElement[];
  const find = (role: string, name: string) => {
    const ranked = elements
      .filter((element) => element.role === role)
      .map((element) => ({ key: element.key, score: similarity(element.name, name) }))
      .sort((a, b) => b.score - a.score);
    return ranked[0] && ranked[0].score >= 0.4 ? ranked[0].key : undefined;
  };
  const steps: Step[] = [];
  const unmapped: string[] = [];
  const push = (action: Step['action'], target: string | undefined, value: string | null, clause: string) => {
    if (target) steps.push({ action, target, value });
    else unmapped.push(clause);
  };

  const clauses = requirement
    .split(
      /\n|(?<=[.;])\s+|,?\s+(?:and then|then|and)\s+(?=(?:add|apply|search|enter|place|the|check|expect)\b)|,\s+(?=(?:add|apply|search|enter|place|expect)\b)/i,
    )
    .map((clause) => clause.trim().replace(/[.;,]$/, ''))
    .filter(Boolean);

  for (const clause of clauses) {
    const quoted = clause.match(/["“']([^"”']+)["”']/)?.[1];
    const amount = clause.match(/\$\s?(\d+(?:\.\d{1,2})?)/)?.[1];
    const searched = clause.match(/(?:search|find)(?: for)?\s+["“']?([\w -]+)/i);
    const added = clause.match(/\badds?\s+(.+?)\s+to\s+(?:the|my|their)?\s*(?:cart|bag)/i);
    const email = clause.match(/[\w.+-]+@[\w-]+\.[\w.]*\w/)?.[0];
    if (searched) {
      push('fill', find('textbox', 'Search products'), quoted ?? searched[1] ?? '', clause);
      push('click', find('button', 'Search'), null, clause);
    } else if (added) {
      for (const product of (added[1] ?? '').split(/\s*(?:,|\band\b)\s*/i).filter(Boolean)) {
        push('click', find('button', `Add ${product.replace(/^(?:an?|the|one)\s+/i, '')} to cart`), null, clause);
      }
    } else if (/coupon|promo/i.test(clause) && /appl|use|enter/i.test(clause)) {
      const code = quoted ?? clause.match(/\b[A-Z]{3,}\d*\b/)?.[0];
      push('fill', code ? find('textbox', 'Coupon code') : undefined, code ?? '', clause);
      if (code) push('click', find('button', 'Apply'), null, clause);
    } else if (email) {
      push('fill', find('textbox', 'Email'), email, clause);
    } else if (/place(?:s)?\s+(?:the|an|my)?\s*order|check\s?out/i.test(clause)) {
      push('click', find('button', 'Place order'), null, clause);
    } else if (amount && /total/i.test(clause)) {
      push('expectText', find('status', 'Total'), `$${Number(amount).toFixed(2)}`, clause);
    } else if (amount && /discount|saving/i.test(clause)) {
      push('expectText', find('status', 'Discount'), `$${Number(amount).toFixed(2)}`, clause);
    } else if (quoted && /see|show|message|confirm|expect/i.test(clause)) {
      push('expectText', find('status', 'Order message'), quoted, clause);
    } else {
      unmapped.push(clause);
    }
  }
  const title = requirement.split(/[.\n]/)[0]?.slice(0, 110) || 'Generated test';
  return { title, steps, unmapped };
}
