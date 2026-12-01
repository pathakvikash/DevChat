import { test, expect } from "./fixtures";

const app = {
  id: "jwks-demo",
  name: "JWKS Demo",
  baseUrl: "https://jwks-demo.example",
  description: "Secretless app",
  goodFor: "Use its tools",
  mcpUrl: "https://jwks-demo.example/api/mcp",
  auth: "orrery-jwks",
  capabilities: [],
  deepLinks: {},
  permission: "read",
  manifestVersion: 1,
  approved: true,
  status: "ok",
  tools: [{ name: "lookup", description: "Look up data", inputSchema: {}, readOnly: true }],
};

test("Add to Orrery link checks a JWKS app automatically and adds it without a secret card", async ({ page }) => {
  const checkedUrls: string[] = [];
  await page.route("**/api/apps?all=1", (route) => route.fulfill({ json: { apps: [], owner: true } }));
  await page.route("**/api/apps/preview", async (route) => {
    checkedUrls.push(route.request().postDataJSON().url);
    await route.fulfill({
      json: {
        manifest: {
          ...app,
          icon: undefined,
          mcp: { url: app.mcpUrl },
          sso: undefined,
          suggest: undefined,
        },
        origin: "https://jwks-demo.example",
        tools: app.tools,
        warnings: [],
      },
    });
  });
  await page.route("**/api/apps", (route) => {
    if (route.request().method() === "POST") return route.fulfill({ json: { app } });
    return route.fulfill({ json: [] });
  });

  await page.goto(`/settings/apps?add=${encodeURIComponent(app.baseUrl)}`);

  await expect(page.getByLabel("App URL")).toHaveValue(app.baseUrl);
  const review = page.getByTestId("app-review");
  await expect(review.getByText("Tools (1)")).toBeVisible();
  await expect.poll(() => checkedUrls).toEqual([app.baseUrl]);
  await review.getByRole("button", { name: "Approve and add" }).click();

  await expect(page.getByTestId("app-secret-box")).toHaveCount(0);
  await expect(page.getByLabel("App URL")).toHaveValue("");
});
