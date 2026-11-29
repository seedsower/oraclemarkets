import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MARKETS, THEMES, WIDTHS } from "./markets";

async function open(page: Page, id: string, width: number, theme: string) {
  await page.setViewportSize({ width, height: width < 600 ? 812 : 1000 });
  if (theme === "light") await page.addInitScript(() => localStorage.setItem("om:theme", "light"));
  await page.goto(`/market/${id}`, { waitUntil: "load" });
}

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("server HTML has the question, % chance, rules and meta line", async ({ request }) => {
  const html = await (await request.get(`/market/${MARKETS.active}`)).text();
  expect(html).toMatch(/<h1[^>]*>[^<]{10,}/);
  expect(html).toMatch(/\d{1,3}%<\/span>/);
  expect(html).toContain("Rules");
  expect(html).toMatch(/Closes in|Closed/);
  expect(html).not.toContain("Loading...");
});

for (const [state, id] of Object.entries(MARKETS))
  for (const theme of THEMES)
    for (const width of WIDTHS)
      test(`${state} · ${theme} · ${width}px`, async ({ page }, info) => {
        await open(page, id, width, theme);
        if (state === "notfound") {
          await expect(
            page.getByRole("heading", { name: /couldn.t find that market/i }),
          ).toBeVisible();
        } else {
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          if (state === "active")
            await expect(page.getByText("chance", { exact: true })).toBeVisible();
          if (state === "closed")
            await expect(page.getByText(/awaiting resolution/).first()).toBeVisible();
          if (state === "resolved")
            await expect(page.getByText(/^Resolved (Yes|No)$/)).toBeVisible();
        }
        expect(await noHorizontalScroll(page)).toBe(true);
        await page.waitForTimeout(1500); // chart + live data
        await page.screenshot({
          path: path.join(info.project.outputDir, "screens", `${state}-${theme}-${width}.png`),
          fullPage: true,
        });
      });

test("mobile: bottom bar opens an accessible trade sheet; Esc closes it", async ({ page }) => {
  await open(page, MARKETS.active, 375, "dark");
  await page
    .getByRole("button", { name: /^Yes \d+¢$/ })
    .last()
    .click();
  const sheet = page.getByRole("dialog", { name: "Trade" });
  await expect(sheet).toBeVisible();
  await expect(page.locator("#trade-amount")).toBeFocused();
  await sheet.getByRole("button", { name: "+$5" }).click();
  await expect(sheet.getByText("To win")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("buy link pre-fills the amount and side, never submits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`/market/${MARKETS.active}?buy=no&amount=3`);
  await expect(page.locator("#trade-amount")).toHaveValue("3");
  await expect(page.getByRole("radio", { name: /^No / })).toHaveAttribute("aria-checked", "true");
});
