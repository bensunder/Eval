import { z } from 'zod';

/** What we remember about an element. Healing compares fingerprints, never screenshots. */
export const ElementSchema = z.object({
  key: z.string(),
  testId: z.string(),
  role: z.string(),
  name: z.string(),
  section: z.string(),
  order: z.number(),
});
export type PageElement = z.infer<typeof ElementSchema>;

export const StepSchema = z.object({
  action: z.enum(['fill', 'click', 'expectText', 'expectHidden', 'expectVisible']),
  target: z.string(),
  value: z.string().nullable(),
});
export type Step = z.infer<typeof StepSchema>;

/**
 * The model writes this plan, never code. The runner only executes these five actions against
 * elements that exist, and code for each framework is generated from the plan by templates.
 */
export const PlanSchema = z.object({
  title: z.string().max(120),
  steps: z.array(StepSchema).max(30),
  unmapped: z.array(z.string()),
});
export type TestPlan = z.infer<typeof PlanSchema>;

export interface PlanReview {
  accepted: boolean;
  problems: string[];
}

export function reviewPlan(plan: TestPlan, elements: PageElement[]): PlanReview {
  const problems: string[] = [];
  const known = new Set(elements.map((element) => element.key));
  for (const step of plan.steps) {
    if (!known.has(step.target)) problems.push(`"${step.target}" is not on the page, so the step was rejected`);
    if ((step.action === 'fill' || step.action === 'expectText') && !step.value) {
      problems.push(`The ${step.action} step on "${step.target}" has no value`);
    }
  }
  if (!plan.steps.some((step) => step.action.startsWith('expect'))) problems.push('The test never checks a result');
  for (const text of plan.unmapped) problems.push(`Could not turn this into a step: "${text}"`);
  return { accepted: problems.length === 0, problems };
}
