import { expect, test } from "@playwright/test";
import { matchLetterheads } from "../assets/placeholders.js";
import { writeZip } from "../assets/zip.js";
import { createDocx, createExport, file, jsonFile } from "./helpers.js";

const MUNICIPALITIES = [
  { pk: 1, name: "Itu", state: "SP", ibgeCode: "3523909" },
  { pk: 2, name: "Santa Rita", state: "PB", ibgeCode: "2513703" },
  { pk: 3, name: "Santa Rita", state: "MA", ibgeCode: "2110203" },
  { pk: 4, name: "Santa Rita do Sapucaí", state: "MG", ibgeCode: "3159605" },
];

for (const [fileName, pk] of [
  ["Timbre - Itu.docx", 1],
  ["TIMBRE_ITU.docx", 1],
  ["3523909.docx", 1],
  ["Timbre - Santa Rita do Sapucai.docx", 4],
  ["Timbre - Santa Rita PB.docx", 2],
  ["Timbre - Santa Rita.docx", null],
  ["Timbre - Ituverava.docx", null],
]) {
  test(`matches "${fileName}" to ${pk ? `municipality ${pk}` : "no municipality"}`, () => {
    const { matches, unmatched } = matchLetterheads(MUNICIPALITIES, [fileName]);

    expect([...matches]).toEqual(pk ? [[pk, [fileName]]] : []);
    expect(unmatched).toEqual(pk ? [] : [fileName]);
  });
}

test.describe("on the page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.setInputFiles("#data-file", jsonFile(createExport()));
    await expect(page.locator("#plan tr")).toHaveCount(2);
  });

  const select = (page, name) => page.getByLabel(`Timbre de ${name}`, { exact: true });

  test("reads a ZIP, matches the files and keeps them after reloading", async ({ page }) => {
    const zip = await writeZip([
      ["timbres/Timbre - Campinas.docx", await createDocx()],
      ["timbres/~$mbre - Campinas.docx", new Uint8Array([1])],
      ["timbres/Timbre - Sumaré.docx", await createDocx()],
    ]);
    await page.setInputFiles("#letterhead-file", file("timbres.zip", zip));

    const status = page.locator("#letterhead-status");
    await expect(status).toContainText("2 timbres salvos.");
    await expect(status).toContainText("Sem município correspondente:\nTimbre - Sumaré.docx");
    await page.reload();
    await expect(select(page, "Campinas")).toHaveValue("Timbre - Campinas.docx");
    await expect(select(page, "Niterói")).toHaveValue("");
  });

  test("refuses invalid files and keeps the stored ones", async ({ page }) => {
    await page.setInputFiles("#letterhead-file", file("Campinas.docx", await createDocx()));
    await expect(page.locator("#letterhead-status")).toHaveText("1 timbre salvo.");

    await page.setInputFiles("#letterhead-file", [
      file("Niterói.docx", new Uint8Array([1, 2, 3])),
      file("Niterói.doc", new Uint8Array([1])),
    ]);
    const status = page.locator("#letterhead-status");
    await expect(status).toContainText("Nenhum timbre válido foi encontrado.");
    await expect(status).toContainText("Niterói.docx: não é um arquivo ZIP válido.");
    await expect(status).toContainText("Niterói.doc: não é um arquivo .docx.");
    await expect(select(page, "Campinas")).toHaveValue("Campinas.docx");
  });

  test("remembers the letterhead chosen by hand, including none", async ({ page }) => {
    await page.setInputFiles("#letterhead-file", [
      file("Campinas.docx", await createDocx()),
      file("Outro.docx", await createDocx()),
    ]);
    await select(page, "Campinas").selectOption("Sem timbre");
    await select(page, "Niterói").selectOption("Outro.docx");
    const readChoices = () =>
      page.evaluate(async () => (await import("/assets/db.js")).getChoices());
    await expect.poll(readChoices).toEqual({ 3509502: "", 3303302: "Outro.docx" });

    await page.reload();
    await expect(select(page, "Campinas")).toHaveValue("");
    await expect(select(page, "Niterói")).toHaveValue("Outro.docx");
  });

  test("asks the user to choose when two files match", async ({ page }) => {
    await page.setInputFiles("#letterhead-file", [
      file("Campinas 1.docx", await createDocx()),
      file("Campinas 2.docx", await createDocx()),
    ]);

    await expect(select(page, "Campinas").locator("option:checked")).toHaveText(
      "Escolha um timbre",
    );
  });
});
