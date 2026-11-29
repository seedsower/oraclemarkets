import { expect, test } from "@playwright/test";
import { MARKETS } from "./markets";

/**
 * Real devnet buys ($1 each) with the dev keypair wallet. Opt-in: start the
 * app with NEXT_PUBLIC_DEV_WALLET_SECRET (funded test wallet) and set E2E_BUY=1.
 */
test.skip(!process.env.E2E_BUY, "set E2E_BUY=1 with a dev-wallet app to run real devnet buys");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`/market/${MARKETS.active}`);
  // The dev wallet auto-connects; the card shows a balance once it has.
  await expect(page.locator("#trade-card").getByText(/^Balance \$/)).toBeVisible();
});

test("buy with the mouse: chip → quote → submit → success toast", async ({ page }) => {
  const card = page.locator("#trade-card");
  await card.getByRole("button", { name: "+$1", exact: true }).click();
  await expect(card.getByText("To win")).toBeVisible();
  const buy = card.getByRole("button", { name: /^Buy Yes · \$1\.00$/ });
  await expect(buy).toBeEnabled();
  await buy.click();
  await expect(page.getByText(/^Bought Yes at \d+¢$/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: /Share your trade/ })).toBeVisible();
});

test("buy with the keyboard only", async ({ page }) => {
  const focusOn = async (name: RegExp) => {
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      const label = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return (el?.getAttribute("aria-label") || el?.textContent || "").trim();
      });
      if (name.test(label)) return;
    }
    throw new Error(`never reached ${name}`);
  };
  await focusOn(/^No \d+¢$|^Yes \d+¢$/);
  await page.keyboard.press("ArrowRight"); // radiogroup: switch side with arrows
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: /^Yes / })).toHaveAttribute("aria-checked", "true");
  await focusOn(/^\+\$1$/);
  await page.keyboard.press("Enter");
  await expect(page.locator("#trade-card").getByText("To win")).toBeVisible();
  await focusOn(/^Buy Yes · \$1\.00$/);
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Bought Yes at \d+¢$/)).toBeVisible({ timeout: 60_000 });
});
