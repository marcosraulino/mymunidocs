import { expect, test } from "@playwright/test";
import { readZip } from "../assets/zip.js";
import { createDocx, paragraph, textOf } from "./helpers.js";

const NOTE = '<w:p><w:r><w:t>Texto</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>';
const COMMENT =
  '<w:p><w:commentRangeStart w:id="1"/><w:r><w:t>Texto</w:t></w:r><w:commentRangeEnd w:id="1"/>' +
  '<w:r><w:commentReference w:id="1"/></w:r></w:p>';

/** Builds the document in the browser, which has DOMParser, and returns its parts as text. */
async function build(page, base, values = {}) {
  await page.goto("/");
  const result = await page.evaluate(
    async ([baseBytes, answers]) => {
      const { openDocx, buildDocument } = await import("/assets/docx.js");
      const resolve = (key) => (key in answers ? { value: answers[key] } : { reason: "vazio" });
      const base = await openDocx(new Uint8Array(baseBytes));
      const { bytes, missing, warnings } = await buildDocument(base, resolve);
      return { bytes: [...bytes], missing: [...missing], warnings: [...warnings] };
    },
    [[...base], values],
  );
  const files = await readZip(new Uint8Array(result.bytes));
  const parts = Object.fromEntries(
    [...files].map(([path, content]) => [path, new TextDecoder().decode(content)]),
  );
  return { ...result, parts, body: parts["word/document.xml"] };
}

test("finds the placeholders of the text and of the notes", async ({ page }) => {
  const base = await createDocx({
    body: paragraph("{{municipality", ".name}} e {{ data }}") + NOTE,
    footnotes: "{{data}} {{data_ano}}",
  });
  await page.goto("/");

  const found = await page.evaluate(
    async (bytes) => {
      const { findPlaceholders, openDocx } = await import("/assets/docx.js");
      return findPlaceholders(await openDocx(new Uint8Array(bytes)));
    },
    [...base],
  );
  expect(found).toEqual(["municipality.name", "data", "data_ano"]);
});

test("replaces a placeholder that Word split into pieces", async ({ page }) => {
  const base = await createDocx({ body: paragraph("Município de {{na", "me}}, em ", "{{data}}.") });
  const { body, missing } = await build(page, base, { name: "Campinas & Região" });

  expect(textOf(body)).toBe("Município de Campinas &amp; Região, em {{data}}.");
  expect(missing).toEqual([["data", "vazio"]]);
});

test("removes the header, the footer and the comments of the base", async ({ page }) => {
  const base = await createDocx({
    body: COMMENT,
    header: "CABEÇALHO",
    footer: "RODAPÉ",
    comments: "SEGREDO",
  });
  const { parts, body, warnings } = await build(page, base);

  expect(Object.keys(parts).filter((path) => /header|footer|comments/.test(path))).toEqual([]);
  expect(Object.values(parts).join()).not.toMatch(/CABEÇALHO|RODAPÉ|SEGREDO|Reference/);
  expect(textOf(body)).toBe("Texto");
  expect(warnings).toEqual(["Os comentários do documento base foram removidos."]);
});

test("replaces the placeholders of the footnotes", async ({ page }) => {
  const base = await createDocx({ body: NOTE, footnotes: "Lei de {{name}}" });
  const { parts, body } = await build(page, base, { name: "Campinas" });

  expect(textOf(parts["word/footnotes.xml"])).toBe("Lei de Campinas");
  expect(body).toContain('<w:footnoteReference w:id="1"/>');
});
