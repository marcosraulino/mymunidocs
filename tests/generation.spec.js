import { expect, test } from "@playwright/test";
import { createDocx, createExport, file, jsonFile, paragraph } from "./helpers.js";

const uploadBase = async (page, ...body) =>
  page.setInputFiles(
    "#base-file",
    file("Decreto.docx", await createDocx({ body: paragraph(...body) })),
  );

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles("#data-file", jsonFile(createExport()));
  await expect(page.locator("#plan tr")).toHaveCount(2);
});

test("shows the problems of the placeholders and lists the models", async ({ page }) => {
  await uploadBase(page, "{{municipality.name}} {{municipality.mayor}}");

  const status = page.locator("#base-status");
  await expect(status).toContainText("Decreto: 2 placeholders.");
  await expect(status).toContainText('{{municipality.mayor}}: "municipality" não tem "mayor".');
  await expect(page.locator("#models")).toContainText("public_body → publicbody");
});

test("refuses a base that is not a Word document", async ({ page }) => {
  await page.setInputFiles("#base-file", file("Decreto.docx", new Uint8Array([1, 2, 3])));

  await expect(page.locator("#base-status")).toContainText("não é um arquivo ZIP válido");
});
