import { expect, test } from "@playwright/test";
import { readZip } from "../assets/zip.js";
import { createDocx, paragraph, textOf } from "./helpers.js";

const NOTE = '<w:p><w:r><w:t>Texto</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>';
const COMMENT =
  '<w:p><w:commentRangeStart w:id="1"/><w:r><w:t>Texto</w:t></w:r><w:commentRangeEnd w:id="1"/>' +
  '<w:r><w:commentReference w:id="1"/></w:r></w:p>';
const LANDSCAPE =
  '<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:pPr></w:p>';
const IMAGE =
  '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata r:id="image"/></v:shape></w:pict></w:r></w:p>';
const LIST =
  '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>';

/** Builds the document in the browser, which has DOMParser, and returns its parts as text. */
async function build(page, base, { values = {}, letterhead = null } = {}) {
  await page.goto("/");
  const result = await page.evaluate(
    async ([baseBytes, letterheadBytes, answers]) => {
      const { openDocx, buildDocument } = await import("/assets/docx.js");
      const open = async (bytes) => (bytes ? openDocx(new Uint8Array(bytes)) : null);
      const resolve = (key) => (key in answers ? { value: answers[key] } : { reason: "vazio" });
      const { bytes, missing, warnings } = await buildDocument(
        await open(baseBytes),
        await open(letterheadBytes),
        resolve,
      );
      return { bytes: [...bytes], missing: [...missing], warnings: [...warnings] };
    },
    [[...base], letterhead && [...letterhead], values],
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
  const { body, missing } = await build(page, base, { values: { name: "Campinas & Região" } });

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

test.describe("with a letterhead", () => {
  const createLetterhead = (options) =>
    createDocx({ header: "PREFEITURA", footer: "Rua A, 1", body: paragraph("antigo"), ...options });

  test("keeps the header, the footer and the page of the letterhead", async ({ page }) => {
    const base = await createDocx({
      body: paragraph("Decreto"),
      header: "MEU",
      sectionXml: '<w:pgSz w:w="1" w:h="1"/>',
    });
    const letterhead = await createLetterhead({ sectionXml: '<w:pgSz w:w="11906" w:h="16838"/>' });
    const { parts, body } = await build(page, base, { letterhead });

    expect(textOf(body)).toBe("Decreto");
    expect(textOf(parts["word/header.xml"])).toBe("PREFEITURA");
    expect(textOf(parts["word/footer.xml"])).toBe("Rua A, 1");
    expect(body.match(/<w:pgSz[^>]*>/g)).toEqual(['<w:pgSz w:w="11906" w:h="16838"/>']);
    expect(Object.values(parts).join()).not.toContain("MEU");
  });

  test("uses the letterhead from the first section", async ({ page }) => {
    const base = await createDocx({ body: paragraph("A") + LANDSCAPE + paragraph("B") });
    const letterhead = await createLetterhead({ sectionXml: "<w:titlePg/>" });
    const { body } = await build(page, base, { letterhead });

    const [first, last] = body.match(/<w:sectPr[\s\S]*?<\/w:sectPr>|<w:sectPr\/>/g);
    expect(first).toMatch(/headerReference[\s\S]*footerReference[\s\S]*landscape[\s\S]*titlePg/);
    expect(last).not.toMatch(/Reference|titlePg/);
  });

  for (const [situation, options] of [
    ["has no notes", {}],
    ["has its own notes", { footnotes: "Nota do timbre" }],
  ]) {
    test(`copies the footnotes when the letterhead ${situation}`, async ({ page }) => {
      const base = await createDocx({ body: NOTE, footnotes: "Lei de {{name}}" });
      const { parts, body } = await build(page, base, {
        values: { name: "Campinas" },
        letterhead: await createLetterhead(options),
      });

      expect(textOf(parts["word/footnotes.xml"])).toBe("Lei de Campinas");
      expect(body).toContain('<w:footnoteReference w:id="1"/>');
      expect(parts["[Content_Types].xml"].match(/footnotes\.xml/g)).toHaveLength(1);
      expect(parts["word/_rels/document.xml.rels"].match(/\/footnotes"/g)).toHaveLength(1);
    });
  }

  test("does not mix the images of the two files", async ({ page }) => {
    const base = await createDocx({ body: IMAGE, image: "imagem do texto" });
    const letterhead = await createLetterhead({ image: "brasão" });
    const { parts, body } = await build(page, base, { letterhead });

    expect(parts["word/media/image1.png"]).toBe("brasão");
    expect(parts["word/media/base_image1.png"]).toBe("imagem do texto");
    const [, id] = body.match(/imagedata[^>]*r:id="([^"]+)"/);
    expect(parts["word/_rels/document.xml.rels"]).toMatch(
      new RegExp(`Id="${id}"[^>]*base_image1.png`),
    );
  });

  test("does not mix the lists of the two files", async ({ page }) => {
    const base = await createDocx({ body: LIST, numbering: "Art. %1" });
    const letterhead = await createLetterhead({ numbering: "%1)" });
    const { parts, body } = await build(page, base, { letterhead });

    expect(body).toContain('<w:numId w:val="2"/>');
    const numbering = parts["word/numbering.xml"];
    const [, format] = numbering.match(/w:numId="2">\s*<w:abstractNumId w:val="(\d+)"/);
    expect(numbering).toMatch(
      new RegExp(`w:abstractNumId="${format}"(?:(?!</w:abstractNum>)[\\s\\S])*Art\\. %1`),
    );
  });

  test("brings the lists to a letterhead without them, with ordinary markers", async ({ page }) => {
    const base = await createDocx({ body: LIST, numbering: '%1"/><w:lvlPicBulletId w:val="0' });
    const { parts, body, warnings } = await build(page, base, {
      letterhead: await createLetterhead(),
    });

    expect(body).toContain('<w:numId w:val="1"/>');
    expect(parts["word/base_numbering.xml"]).toContain('<w:num w:numId="1">');
    expect(parts["word/base_numbering.xml"]).not.toContain("PicBullet");
    expect(warnings).toEqual([
      "As listas com imagem no marcador passaram a ter marcadores comuns.",
    ]);
  });

  test("uses the styles of the base and keeps the others", async ({ page }) => {
    const base = await createDocx({ styles: ["Normal", "Artigo"] });
    const letterhead = await createLetterhead({ styles: ["Normal", "Brasao"] });
    const { parts } = await build(page, base, { letterhead });

    const styles = [...parts["word/styles.xml"].matchAll(/w:styleId="(\w+)"/g)];
    expect(styles.map(([, id]) => id)).toEqual(["Normal", "Artigo", "Brasao"]);
  });
});

test("keeps the page and the footnotes of the base without a letterhead", async ({ page }) => {
  const base = await createDocx({
    body: NOTE,
    footnotes: "Lei de {{name}}",
    sectionXml: '<w:pgSz w:w="11906" w:h="16838"/>',
  });
  const { parts, body } = await build(page, base, { values: { name: "Campinas" } });

  expect(textOf(parts["word/footnotes.xml"])).toBe("Lei de Campinas");
  expect(body).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
});
