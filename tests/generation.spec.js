import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { readZip } from "../assets/zip.js";
import { createDocx, createExport, file, jsonFile, paragraph, textOf } from "./helpers.js";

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
  await expect(page.locator("#generate")).toBeDisabled();
});

test("refuses a base that is not a Word document", async ({ page }) => {
  await page.setInputFiles("#base-file", file("Decreto.docx", new Uint8Array([1, 2, 3])));

  await expect(page.locator("#base-status")).toContainText("não é um arquivo ZIP válido");
});

/** Clicks the button and returns the text of each generated document. */
async function generate(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#generate")]);
  const documents = {};
  for (const [name, bytes] of await readZip(
    new Uint8Array(await readFile(await download.path())),
  )) {
    const parts = await readZip(bytes);
    const read = (path) => textOf(new TextDecoder().decode(parts.get(path)));
    documents[name] = {
      body: read("word/document.xml"),
      header: parts.has("word/header.xml") ? read("word/header.xml") : null,
    };
  }
  return { fileName: download.suggestedFilename(), documents };
}

test("generates one document per municipality, with and without letterhead", async ({ page }) => {
  await page.setInputFiles(
    "#letterhead-file",
    file("Campinas.docx", await createDocx({ header: "PREFEITURA DE CAMPINAS" })),
  );
  await uploadBase(page, "{{MUNICIPALITY.NAME}}, {{data}}: {{publicbody[kind=city_hall].cnpj}}");
  await page.fill("#date", "2026-12-06");
  await expect(page.locator("#summary")).toHaveText("2 de 2 municípios marcados · 1 sem timbre");
  await expect(page.locator("#plan tr").last()).toContainText('"cnpj" está vazio');

  const { fileName, documents } = await generate(page);
  expect(fileName).toBe("Decreto - 2026-12-06.zip");
  expect(documents).toEqual({
    "Decreto - Campinas SP.docx": {
      body: "CAMPINAS, 06/12/2026: 11.222.333/0001-81",
      header: "PREFEITURA DE CAMPINAS",
    },
    "Decreto - Niterói RJ.docx": {
      body: "NITERÓI, 06/12/2026: {{publicbody[kind=city_hall].cnpj}}",
      header: null,
    },
  });
  await expect(page.locator("#generate-status")).toHaveText(
    "2 documentos gerados.\nPendências:\n" +
      'Niterói/RJ: {{publicbody[kind=city_hall].cnpj}}: "cnpj" está vazio',
  );
});

test("selects only the rows that match the search", async ({ page }) => {
  await uploadBase(page, "{{municipality.name}}");
  await page.uncheck("#select-all");
  await expect(page.locator("#generate")).toBeDisabled();

  await page.fill("#search", "niteroi rj");
  await expect(page.locator("#plan tr")).toHaveCount(1);
  await page.check("#select-all");
  await page.fill("#search", "");

  await expect(page.locator("#summary")).toContainText("1 de 2 municípios marcados");
  expect(Object.keys((await generate(page)).documents)).toEqual(["Decreto - Niterói RJ.docx"]);
});

test("leaves out a municipality with two letterheads until the user chooses", async ({ page }) => {
  await uploadBase(page, "{{municipality.name}}");
  await page.setInputFiles("#letterhead-file", [
    file("Campinas 1.docx", await createDocx()),
    file("Campinas 2.docx", await createDocx()),
  ]);
  await expect(page.getByLabel("Gerar para Campinas")).toBeDisabled();
  await expect(page.locator("#generate")).toHaveText("Gerar 1 documento");

  await page.getByLabel("Timbre de Campinas").selectOption("Campinas 2.docx");
  await expect(page.locator("#generate")).toHaveText("Gerar 2 documentos");
});

test("goes on when one document cannot be generated", async ({ page }) => {
  const { writeZip } = await import("../assets/zip.js");
  const parts = await readZip(await createDocx({ styles: ["Normal"] }));
  parts.set("word/styles.xml", new TextEncoder().encode("<w:styles"));
  await page.setInputFiles("#letterhead-file", file("Campinas.docx", await writeZip(parts)));
  const base = await createDocx({ body: paragraph("Texto"), styles: ["Normal"] });
  await page.setInputFiles("#base-file", file("Ofício.docx", base));

  expect(Object.keys((await generate(page)).documents)).toEqual(["Ofício - Niterói RJ.docx"]);
  await expect(page.locator("#generate-status")).toContainText(
    "Campinas/SP: documento NÃO gerado (a parte word/styles.xml está corrompida)",
  );
});
