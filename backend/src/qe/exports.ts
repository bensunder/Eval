import type { ApiTest } from './api-tests.js';
import type { PageElement, Step, TestPlan } from './plan.js';
import { SHOP_API_KEY } from './shop.js';

const quote = (text: string) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', ' ')}'`;

/** Playwright page object plus spec, in TypeScript. */
export function toPlaywright(plan: TestPlan, elements: PageElement[]): string {
  const used = elements.filter((element) => plan.steps.some((step) => step.target === element.key));
  const locators = used.map(
    (element) => `  readonly ${element.key} = this.page.getByTestId(${quote(element.testId)});`,
  );
  const line = (step: Step): string => {
    const target = `shop.${step.target}`;
    switch (step.action) {
      case 'fill':
        return `await ${target}.fill(${quote(step.value ?? '')});`;
      case 'click':
        return `await ${target}.click();`;
      case 'expectText':
        return step.value?.startsWith('$')
          ? `await expect(${target}).toHaveText(${quote(step.value)});`
          : `await expect(${target}).toContainText(${quote(step.value ?? '')});`;
      case 'expectVisible':
        return `await expect(${target}).toBeVisible();`;
      case 'expectHidden':
        return `await expect(${target}).toBeHidden();`;
    }
  };
  return `import { expect, type Page, test } from '@playwright/test';

class ShopPage {
  constructor(private readonly page: Page) {}

${locators.join('\n')}

  async open(): Promise<void> {
    await this.page.goto(process.env.SHOP_URL ?? 'http://localhost:8095/shop/classic/');
  }
}

test(${quote(plan.title)}, async ({ page }) => {
  const shop = new ShopPage(page);
  await shop.open();
${plan.steps.map((step) => `  ${line(step)}`).join('\n')}
});
`;
}

/** Postman collection v2.1, runnable with Newman. */
export function toPostman(tests: ApiTest[]): string {
  const collection = {
    info: {
      name: 'Shop API contract tests',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [
      { key: 'baseUrl', value: 'http://localhost:8095/shop/classic' },
      { key: 'apiKey', value: SHOP_API_KEY },
    ],
    item: tests.map((test) => ({
      name: test.name,
      event: [
        {
          listen: 'test',
          script: {
            type: 'text/javascript',
            exec: [
              `pm.test('returns HTTP ${test.expectedStatus}', () => pm.response.to.have.status(${test.expectedStatus}));`,
            ],
          },
        },
      ],
      request: {
        method: 'POST',
        header: [
          { key: 'content-type', value: 'application/json' },
          ...(test.withKey ? [{ key: 'x-api-key', value: '{{apiKey}}' }] : []),
        ],
        url: `{{baseUrl}}${test.path}`,
        body: { mode: 'raw', raw: JSON.stringify(test.body) },
      },
    })),
  };
  return JSON.stringify(collection, null, 2);
}

/** JUnit 5 + REST Assured. */
export function toRestAssured(tests: ApiTest[]): string {
  const methods = tests.map((test) => {
    const words = test.name
      .replace(/[^A-Za-z0-9 -]/g, '')
      .replace('-1', 'minus one')
      .split(/[ -]+/)
      .filter(Boolean);
    const method = words.map((word, i) => (i === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1))).join('');
    const key = test.withKey ? '\n            .header("x-api-key", API_KEY)' : '';
    return `    @Test
    void ${method}() {
        given()
            .baseUri(BASE_URL)
            .contentType(ContentType.JSON)${key}
            .body(${JSON.stringify(JSON.stringify(test.body))})
        .when()
            .post("${test.path}")
        .then()
            .statusCode(${test.expectedStatus});
    }`;
  });
  return `import static io.restassured.RestAssured.given;

import io.restassured.http.ContentType;
import org.junit.jupiter.api.Test;

class ShopApiContractTest {
    private static final String BASE_URL =
        System.getProperty("baseUrl", "http://localhost:8095/shop/classic");
    private static final String API_KEY = System.getProperty("apiKey", "${SHOP_API_KEY}");

${methods.join('\n\n')}
}
`;
}
