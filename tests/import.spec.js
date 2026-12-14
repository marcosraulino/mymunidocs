import { expect, test } from "@playwright/test";
import { createExport, jsonFile } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("stores the data and shows it again after reloading the page", async ({ page }) => {
  await expect(page.locator("#data-status")).toHaveText("Nenhum dado salvo neste navegador.");

  await page.setInputFiles("#data-file", jsonFile(createExport()));
  const summary = "2 municípios e 12 registros, de dados.json";
  await expect(page.locator("#data-status")).toContainText(summary);

  await page.reload();
  await expect(page.locator("#data-status")).toContainText(summary);
});

test("keeps the stored data when the new file is refused", async ({ page }) => {
  await page.setInputFiles("#data-file", jsonFile(createExport()));
  await expect(page.locator("#data-status")).toContainText("2 municípios");

  await page.setInputFiles("#data-file", jsonFile("[]", "errado.json"));
  await expect(page.locator("#data-status")).toContainText("O arquivo não pode ser usado");

  await page.reload();
  await expect(page.locator("#data-status")).toContainText("de dados.json");
});

test("asks for the JSON again when the stored data cannot be read anymore", async ({ page }) => {
  await page.evaluate(async () => {
    const db = await import("/assets/db.js");
    await db.saveData("[]", "antigo.json");
  });

  await page.reload();
  await expect(page.locator("#data-status")).toContainText("Carregue o JSON novamente.");
});

test("clears everything after a confirmation", async ({ page }) => {
  await page.setInputFiles("#data-file", jsonFile(createExport()));
  await expect(page.locator("#data-status")).toContainText("2 municípios");

  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#clear");
  await expect(page.locator("#data-status")).toHaveText("Nenhum dado salvo neste navegador.");
});

test("never shows the content of a file as HTML", async ({ page }) => {
  const name = "<img src=x onerror=alert(1)>.json";
  await page.setInputFiles("#data-file", jsonFile(createExport(), name));

  await expect(page.locator("#data-status")).toContainText(name);
  await expect(page.locator("img")).toHaveCount(0);
});
