// The demo of docs/DEMO.md, step by step. If you change one, change the other.
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { env } = require("./environment");

// Runs a command in backend/, as the person who gives the demo does
const command = (...args) => execFileSync("npm", ["run", "-s", ...args], { cwd: path.join(__dirname, "..", "backend"), env, encoding: "utf8" });

const card = (page, id) => page.locator("div.rounded-xl", { hasText: id }).first();
const panel = (page) => page.getByRole("dialog");
const tab = (page, name) => page.getByRole("navigation").getByRole("button", { name });
const chanceOf = async (page, cause) => parseInt(await panel(page).getByRole("listitem").filter({ hasText: cause }).first().innerText().then((t) => t.match(/(\d+)%/)[1]), 10);

test("the demo", async ({ page }) => {
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  command("pipeline", "--", "outage", "open-meteo", "off");

  await test.step("sign up, and become Admin", async () => {
    const email = `demo-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByText("Sign up").click();
    await page.getByPlaceholder("John Doe").fill("Demo");
    await page.getByPlaceholder("you@company.com").fill(email);
    await page.getByPlaceholder("••••••••").fill("a long password");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("heading", { name: "Shipment Tracker" })).toBeVisible();
    command("set-role", "--", email, "Admin");
    await page.reload();
  });

  await test.step("1. four delays arrive on the open page, each with a risk score and a cause or an honest no", async () => {
    await page.getByRole("button", { name: "Reset Demo" }).click();
    await expect(page.getByText("Listening for carrier webhooks...")).toBeVisible();
    await expect(page.getByText("Why late?")).toHaveCount(4, { timeout: 90_000 });
    await expect(page.getByText(/Most likely cause|not enough evidence/)).toHaveCount(4);
    for (const id of ["SH-001", "SH-002", "SH-003", "SH-004"]) await expect(card(page, id).getByText(/(Medium|High) risk/)).toBeVisible();
  });

  await test.step("2. a breakdown, with the evidence and the records behind it", async () => {
    await card(page, "SH-003").getByText("Why late?").click();
    await expect(panel(page).getByText(/Most likely cause: breakdown/)).toBeVisible();
    await expect(panel(page).getByText("What to do:")).toBeVisible();
    await panel(page).getByText(/^Show \d+ record/).first().click();
    await expect(panel(page).getByText(/Carrier's report|Weather/).first()).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await test.step("3. a truck that stands still, while the weather service is down", async () => {
    command("pipeline", "--", "outage", "open-meteo", "on");
    command("simulate", "--", "SH-005-L1", "stopped");
    command("send-delay", "--", "SH-005", "SH-005-L1", "5", "storm");
    await card(page, "SH-005").getByText("Why late?").click();
    await expect(panel(page).getByRole("region", { name: "Not known" })).toContainText("The weather");
    await expect(panel(page).getByText(/not enough evidence/).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await tab(page, "Data Sources").click();
    await expect(page.getByText("Blocked")).toBeVisible({ timeout: 40_000 });
  });

  await test.step("4. meanwhile: vendor scores, and the deliveries behind a number", async () => {
    command("pipeline", "--", "outage", "open-meteo", "off");
    await tab(page, "Vendor Scorecards").click();
    const late = page.getByRole("article", { name: "FastFreight Shipping" }).getByRole("button", { name: /^\d+\s*late/ });
    const number = (await late.innerText()).match(/\d+/)[0];
    await late.click();
    await expect(panel(page).getByText(`${number} legs`)).toBeVisible();
    await expect(panel(page).getByText("On its way").first()).toBeVisible(); // today's delays count already
    await page.keyboard.press("Escape");
  });

  await test.step("5. the weather returns by itself: skies were clear, and the storm is no longer likely", async () => {
    await tab(page, "Shipment Tracker").click();
    await card(page, "SH-005").getByText("Why late?").click();
    const history = panel(page).getByRole("region", { name: "How the answer developed" });
    await expect(history.getByText("New: The weather was normal")).toBeVisible({ timeout: 150_000 });
    expect(await chanceOf(page, "Breakdown")).toBeGreaterThan(await chanceOf(page, "Bad weather"));
    await expect(panel(page).getByText(/Ask the carrier for proof/)).toBeVisible();
  });

  await test.step("6. the truck reports a fault, and the open panel names the cause, against the carrier's word", async () => {
    command("send-fault", "--", "SH-005", "SH-005-L1", "Gearbox failure");
    await expect(panel(page).getByText(/Most likely cause: breakdown/)).toBeVisible();
    await expect(panel(page).getByText(/proof of its reason before you accept it/)).toBeVisible();
    await expect(panel(page).getByRole("region", { name: "Makes no real difference" })).toContainText("The carrier blames the weather");
    await page.keyboard.press("Escape");
    await expect(card(page, "SH-005").getByText(/Most likely cause: breakdown/)).toBeVisible();
  });

  expect(problems).toEqual([]);
});
