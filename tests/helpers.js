/** Files used by the tests. Everything is created in memory, with fictitious data. */

import { writeZip } from "../assets/zip.js";

const record = (model, pk, fields) => ({ model: `municipalities.${model}`, pk, fields });

/** The records of a MyMuniBase export. Each call returns a new list, which a test may change. */
export function createExport() {
  return [
    record("municipality", 1, { name: "Niterói", state: "RJ", ibge_code: "3303302" }),
    record("municipality", 2, { name: "Campinas", state: "SP", ibge_code: "3509502" }),
    record("position", 1, { name: "Prefeito(a)" }),
    record("publicofficial", 1, { name: "Ana Beatriz Lima", cpf: "52998224725" }),
    record("publicofficial", 2, { name: "João Carlos Souza", cpf: "" }),
    record("publicofficial", 3, { name: "Marcos Antônio Reis", cpf: "" }),
    record("publicbody", 1, { municipality: 2, kind: "city_hall", cnpj: "11222333000181" }),
    record("publicbody", 2, { municipality: 2, kind: "city_council", cnpj: "12ABC34501DE35" }),
    record("publicbody", 3, { municipality: 1, kind: "city_hall", cnpj: "" }),
    record("appointment", 1, {
      public_official: 1,
      public_body: 1,
      position: 1,
      end_date: null,
    }),
    record("appointment", 2, {
      public_official: 2,
      public_body: 1,
      position: 1,
      end_date: "2024-12-31",
    }),
    record("appointment", 3, {
      public_official: 3,
      public_body: 3,
      position: 1,
      end_date: null,
    }),
  ];
}

export const jsonFile = (content, name = "dados.json") => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)),
});

export const file = (name, bytes) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(bytes),
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const encoder = new TextEncoder();

/** A paragraph with one piece of text per argument, as Word does when it splits the text. */
export const paragraph = (...pieces) =>
  `<w:p>${pieces.map((text) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`).join("")}</w:p>`;

/** The XML of the parts a document may have, besides the body. */
const PART_XML = {
  header: (text) => `<w:hdr ${W} ${R}>${paragraph(text)}</w:hdr>`,
  footer: (text) => `<w:ftr ${W} ${R}>${paragraph(text)}</w:ftr>`,
  footnotes: (text) => `<w:footnotes ${W} ${R}>
    <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
    <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
    <w:footnote w:id="1">${paragraph(text)}</w:footnote>
  </w:footnotes>`,
  comments: (text) =>
    `<w:comments ${W}><w:comment w:id="1" w:author="Revisor">${paragraph(text)}</w:comment></w:comments>`,
  styles: (names) =>
    `<w:styles ${W}>${names
      .map(
        (name) =>
          `<w:style w:type="paragraph" w:styleId="${name}"><w:name w:val="${name}"/></w:style>`,
      )
      .join("")}</w:styles>`,
  numbering: (text) => `<w:numbering ${W}>
    <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${text}"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  </w:numbering>`,
};

/**
 * Builds a Word document. Besides the body, each option creates the part with the same name:
 * { body, sectionXml, header, footer, footnotes, comments, styles }.
 * `numbering` is the text of the list marker and `image` is the content of word/media/image1.png.
 */
export function createDocx({ body = paragraph(""), sectionXml = "", image, ...options } = {}) {
  const parts = Object.entries(options).map(([type, content]) => [type, PART_XML[type](content)]);
  const references = ["header", "footer"]
    .filter((type) => type in options)
    .map((type) => `<w:${type}Reference w:type="default" r:id="${type}"/>`);
  const files = {
    "[Content_Types].xml": `<Types xmlns="${PACKAGE}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="${WORD_TYPE}.document.main+xml"/>
      ${parts.map(([type]) => `<Override PartName="/word/${type}.xml" ContentType="${WORD_TYPE}.${type}+xml"/>`).join("")}
    </Types>`,
    "_rels/.rels": `<Relationships xmlns="${PACKAGE}/relationships">
      <Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="word/document.xml"/>
    </Relationships>`,
    "word/document.xml": `<w:document ${W} ${R}><w:body>
      ${body}<w:sectPr>${references.join("")}${sectionXml}</w:sectPr>
    </w:body></w:document>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="${PACKAGE}/relationships">
      ${parts.map(([type]) => `<Relationship Id="${type}" Type="${REL_TYPE}/${type}" Target="${type}.xml"/>`).join("")}
      ${image ? `<Relationship Id="image" Type="${REL_TYPE}/image" Target="media/image1.png"/>` : ""}
    </Relationships>`,
    ...Object.fromEntries(parts.map(([type, xml]) => [`word/${type}.xml`, xml])),
    ...(image ? { "word/media/image1.png": image } : {}),
  };
  return writeZip(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]));
}

/** The visible text of an XML part. */
export const textOf = (xml) => xml.replace(/<[^>]+>/g, "").trim();
