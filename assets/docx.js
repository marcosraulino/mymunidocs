/**
 * Builds the Word documents.
 *
 * A .docx is a ZIP with XML parts. Each part may have a .rels file with its relationships, which
 * link the ids used in the XML (r:id) to other parts, such as images, headers and styles.
 *
 * The generated document is a copy of the base document without its header, footer and comments,
 * and with the placeholders replaced.
 */

import { readZip, writeZip } from "./zip.js";

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
};
const CONTENT_TYPES = "[Content_Types].xml";

const folderOf = (path) => path.slice(0, path.lastIndexOf("/") + 1);
const relsPathOf = (path) => `${folderOf(path)}_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`;

/** Path inside the package of a relationship target, which is relative to its source part. */
function resolveTarget(source, target) {
  return decodeURIComponent(new URL(target, `file:///${source}`).pathname).slice(1);
}

/** The parts of a .docx, parsed only when they are needed. */
class Package {
  constructor(files) {
    this.files = new Map(files);
    this.documents = new Map();
  }

  xml(path) {
    if (!this.documents.has(path)) {
      const text = new TextDecoder().decode(this.files.get(path));
      const document = new DOMParser().parseFromString(text, "application/xml");
      if (document.querySelector("parsererror")) throw new Error(`a parte ${path} está corrompida`);
      this.documents.set(path, document);
    }
    return this.documents.get(path);
  }

  relationships(source) {
    const path = relsPathOf(source);
    if (!this.files.has(path)) return [];
    return [...this.xml(path).getElementsByTagNameNS(NS.rels, "Relationship")];
  }

  /** Path of the part linked to `source` by a relationship type, such as "styles". */
  linkedPart(source, type) {
    const found = this.relationships(source).find((rel) =>
      rel.getAttribute("Type").endsWith(`/${type}`),
    );
    const path = found && resolveTarget(source, found.getAttribute("Target"));
    return this.files.has(path) ? path : null;
  }

  get mainPart() {
    const path = this.linkedPart("", "officeDocument");
    if (!path) throw new Error("não é um documento do Word");
    return path;
  }

  get body() {
    const [body] = this.xml(this.mainPart).getElementsByTagNameNS(NS.w, "body");
    if (!body) throw new Error("não é um documento do Word");
    return body;
  }

  /** Removes the parts linked to `source` by the given relationship types. */
  removeLinkedParts(source, types) {
    const overrides = [...this.xml(CONTENT_TYPES).getElementsByTagName("Override")];
    for (const rel of this.relationships(source)) {
      if (!types.includes(rel.getAttribute("Type").split("/").at(-1))) continue;
      const path = resolveTarget(source, rel.getAttribute("Target"));
      rel.remove();
      this.files.delete(path);
      this.files.delete(relsPathOf(path));
      this.documents.delete(path);
      overrides.find((item) => item.getAttribute("PartName") === `/${path}`)?.remove();
    }
  }

  async toBytes() {
    const serializer = new XMLSerializer();
    for (const [path, document] of this.documents) {
      const text = serializer.serializeToString(document).replace(/^<\?xml.*?\?>\s*/, "");
      const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
      this.files.set(path, new TextEncoder().encode(declaration + text));
    }
    return writeZip(this.files);
  }
}

/** Opens a .docx and returns its parts. Throws when it is not a Word document. */
export async function openDocx(bytes) {
  const { files, body } = new Package(await readZip(bytes));
  return body && files;
}

const elements = (root, name) => [...root.getElementsByTagNameNS(NS.w, name)];

// Placeholders

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * Word splits the text of a paragraph into several pieces, sometimes in the middle of a word, so
 * placeholders are searched in the joined text of each paragraph.
 */
function paragraphTexts(root) {
  return elements(root, "p").map((paragraph) =>
    elements(paragraph, "t").filter((text) => text.closest("p") === paragraph),
  );
}

const joinText = (pieces) => pieces.map((piece) => piece.textContent).join("");

/** Replaces part of the joined text. The value goes in the first piece and takes its format. */
function replaceRange(pieces, start, end, value) {
  let position = 0;
  let replacement = value;
  for (const piece of pieces) {
    const text = piece.textContent;
    const from = Math.max(start - position, 0);
    const to = Math.min(end - position, text.length);
    position += text.length;
    if (from >= to) continue;
    piece.textContent = text.slice(0, from) + replacement + text.slice(to);
    piece.setAttribute("xml:space", "preserve");
    replacement = "";
  }
}

/** Replaces the placeholders with a value and returns a Map with the reasons of the others. */
function replacePlaceholders(root, resolve) {
  const missing = new Map();
  for (const pieces of paragraphTexts(root)) {
    // From the last to the first, so the positions of the previous ones stay valid.
    for (const match of [...joinText(pieces).matchAll(PLACEHOLDER)].reverse()) {
      const { value, reason } = resolve(match[1]);
      if (value === undefined) missing.set(match[1], reason);
      else replaceRange(pieces, match.index, match.index + match[0].length, value);
    }
  }
  return missing;
}

/** The text of the document: the body and, when they exist, the footnotes and the endnotes. */
function textParts(pkg) {
  const paths = ["footnotes", "endnotes"].map((type) => pkg.linkedPart(pkg.mainPart, type));
  return [pkg.mainPart, ...paths.filter(Boolean)].map((path) => pkg.xml(path));
}

/** Placeholders used in a document, without repetition. */
export function findPlaceholders(files) {
  const texts = textParts(new Package(files)).flatMap(paragraphTexts).map(joinText);
  return [
    ...new Set(texts.flatMap((text) => [...text.matchAll(PLACEHOLDER)].map(([, key]) => key))),
  ];
}

// Base document

/** Removes what never goes to the generated document: comments and the base header and footer. */
function cleanBase(base, warnings) {
  for (const document of textParts(base)) {
    // titlePg asks for a different header and footer on the first page.
    for (const name of ["headerReference", "footerReference", "titlePg"]) {
      for (const item of elements(document, name)) item.remove();
    }
    for (const name of ["commentRangeStart", "commentRangeEnd", "commentReference"]) {
      for (const item of elements(document, name)) {
        item.remove();
        warnings.add("Os comentários do documento base foram removidos.");
      }
    }
  }
  base.removeLinkedParts(base.mainPart, [
    "header",
    "footer",
    "comments",
    "commentsExtended",
    "commentsIds",
    "commentsExtensible",
    "people",
  ]);
}

/**
 * Builds the document of one municipality from the parts returned by openDocx().
 * `resolve` answers each placeholder with { value } or { reason }.
 * Returns { bytes, missing: Map(placeholder -> reason), warnings: Set }.
 */
export async function buildDocument(baseFiles, resolve) {
  const warnings = new Set();
  const output = new Package(baseFiles);
  cleanBase(output, warnings);

  const missing = new Map();
  for (const document of textParts(output)) {
    for (const [key, reason] of replacePlaceholders(document, resolve)) missing.set(key, reason);
  }
  return { bytes: await output.toBytes(), missing, warnings };
}
