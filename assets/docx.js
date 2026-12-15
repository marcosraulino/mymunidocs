/**
 * Builds the Word documents.
 *
 * A .docx is a ZIP with XML parts. Each part may have a .rels file with its relationships, which
 * link the ids used in the XML (r:id) to other parts, such as images, headers and styles.
 *
 * With a letterhead, the generated document starts from the letterhead file, which keeps its
 * header, footer and page, and receives the body of the base document with everything it needs:
 * styles, lists, notes, images and links. Without a letterhead, it is a copy of the base document
 * without header and footer.
 */

import { readZip, writeZip } from "./zip.js";

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  xmlns: "http://www.w3.org/2000/xmlns/",
};
const CONTENT_TYPES = "[Content_Types].xml";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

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

  /** Adds a part, or replaces it, from a parsed document or from its bytes. */
  setPart(path, content) {
    if (content instanceof Document) this.documents.set(path, content);
    else this.files.set(path, content);
    if (!this.files.has(path)) this.files.set(path, new Uint8Array());
  }

  addRelationship(source, type, target, isExternal = false) {
    const path = relsPathOf(source);
    if (!this.files.has(path)) {
      this.setPart(
        path,
        new DOMParser().parseFromString(`<Relationships xmlns="${NS.rels}"/>`, "application/xml"),
      );
    }
    const document = this.xml(path);
    const ids = this.relationships(source).map((rel) => rel.getAttribute("Id"));
    let number = ids.length + 1;
    while (ids.includes(`rIdBase${number}`)) number++;
    const id = `rIdBase${number}`;
    const rel = document.createElementNS(NS.rels, "Relationship");
    rel.setAttribute("Id", id);
    rel.setAttribute("Type", type);
    rel.setAttribute("Target", target);
    if (isExternal) rel.setAttribute("TargetMode", "External");
    document.documentElement.append(rel);
    return id;
  }

  /** Copies the content type of a part of another package to a part of this one. */
  copyContentType(path, source, sourcePath) {
    const find = (pkg, tag, attribute, value) =>
      [...pkg.xml(CONTENT_TYPES).getElementsByTagName(tag)].find(
        (item) => item.getAttribute(attribute).toLowerCase() === value.toLowerCase(),
      );
    const types = this.xml(CONTENT_TYPES);
    const override = find(source, "Override", "PartName", `/${sourcePath}`);
    const extension = sourcePath.split(".").at(-1);
    if (override) {
      const copy = types.importNode(override, true);
      copy.setAttribute("PartName", `/${path}`);
      types.documentElement.append(copy);
    } else if (!find(this, "Default", "Extension", extension)) {
      const item = find(source, "Default", "Extension", extension);
      if (item) types.documentElement.prepend(types.importNode(item, true));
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

// Base document and letterhead

/** Copies a part, and the parts it depends on, under a name that is free in the letterhead. */
function copyPart(base, output, path, copied) {
  if (copied.has(path)) return copied.get(path);
  let newPath = path;
  while (output.files.has(newPath) || newPath === path) {
    newPath = `${folderOf(newPath)}base_${newPath.slice(newPath.lastIndexOf("/") + 1)}`;
  }
  copied.set(path, newPath);
  output.setPart(newPath, base.files.get(path));
  output.copyContentType(newPath, base, path);

  if (base.files.has(relsPathOf(path))) {
    const rels = base.xml(relsPathOf(path)).cloneNode(true);
    for (const rel of rels.getElementsByTagNameNS(NS.rels, "Relationship")) {
      const target = resolveTarget(path, rel.getAttribute("Target"));
      if (rel.getAttribute("TargetMode") !== "External" && base.files.has(target)) {
        rel.setAttribute("Target", `/${encodeURI(copyPart(base, output, target, copied))}`);
      }
    }
    output.setPart(relsPathOf(newPath), rels);
  }
  return newPath;
}

/** Brings the images, links and objects used in `nodes` and points the nodes to the copies. */
function copyRelationships(base, basePath, output, outputPath, nodes, copied, warnings) {
  const newIds = new Map();
  const relationships = base.relationships(basePath);

  const copyRelationship = (id) => {
    const rel = relationships.find((item) => item.getAttribute("Id") === id);
    const type = rel?.getAttribute("Type");
    const target = rel?.getAttribute("Target");
    if (rel?.getAttribute("TargetMode") === "External") {
      return output.addRelationship(outputPath, type, target, true);
    }
    const path = rel && resolveTarget(basePath, target);
    if (!base.files.has(path)) {
      warnings.add("O documento base cita uma imagem ou um objeto que não está no arquivo.");
      return null;
    }
    return output.addRelationship(
      outputPath,
      type,
      `/${encodeURI(copyPart(base, output, path, copied))}`,
    );
  };

  for (const element of nodes.flatMap((node) => [node, ...node.getElementsByTagName("*")])) {
    for (const attribute of [...element.attributes]) {
      if (attribute.namespaceURI !== NS.r) continue;
      if (!newIds.has(attribute.value)) {
        newIds.set(attribute.value, copyRelationship(attribute.value));
      }
      const newId = newIds.get(attribute.value);
      if (newId) attribute.value = newId;
      else element.removeAttributeNode(attribute);
    }
  }
}

/** Keeps the namespaces declared in `source`, so Word understands the nodes that came from it. */
function mergeNamespaces(source, target) {
  for (const { name, value, prefix } of source.attributes) {
    if (prefix === "xmlns" && !target.hasAttribute(name)) {
      target.setAttributeNS(NS.xmlns, name, value);
    }
  }
  const ignorable = [source, target].flatMap((element) =>
    (element.getAttributeNS(NS.mc, "Ignorable") ?? "").split(/\s+/).filter(Boolean),
  );
  if (ignorable.length) {
    target.setAttributeNS(NS.mc, "mc:Ignorable", [...new Set(ignorable)].join(" "));
  }
}

const numberOf = (element, name) => Number(element.getAttributeNS(NS.w, name));
const setValue = (element, name, value) => element.setAttributeNS(NS.w, `w:${name}`, value);
const highest = (items, name) => Math.max(0, ...items.map((item) => numberOf(item, name)));

/** Pictures used as list markers belong to another part, so the lists get ordinary markers. */
function removePictureBullets(numbering, warnings) {
  for (const name of ["numPicBullet", "lvlPicBulletId"]) {
    for (const item of elements(numbering, name)) {
      item.remove();
      warnings.add("As listas com imagem no marcador passaram a ter marcadores comuns.");
    }
  }
}

/** Adds the lists of the base, renumbered so they do not continue the ones in the letterhead. */
function mergeNumbering(base, output, roots, warnings) {
  const basePath = base.linkedPart(base.mainPart, "numbering");
  if (!basePath) return;
  const source = base.xml(basePath).documentElement;
  removePictureBullets(source, warnings);

  const outputPath = output.linkedPart(output.mainPart, "numbering");
  if (!outputPath) {
    const newPath = copyPart(base, output, basePath, new Map());
    output.setPart(newPath, base.xml(basePath));
    output.addRelationship(output.mainPart, `${REL_TYPE}/numbering`, `/${newPath}`);
    return;
  }

  const target = output.xml(outputPath).documentElement;
  const listShift = highest(elements(target, "num"), "numId");
  const formatShift = highest(elements(target, "abstractNum"), "abstractNumId") + 1;
  const firstList = elements(target, "num")[0] ?? null;

  for (const format of elements(source, "abstractNum")) {
    const copy = output.xml(outputPath).importNode(format, true);
    setValue(copy, "abstractNumId", numberOf(copy, "abstractNumId") + formatShift);
    // Word joins lists that share this identifier.
    for (const item of elements(copy, "nsid")) item.remove();
    target.insertBefore(copy, firstList);
  }
  const lastList = elements(target, "num").at(-1);
  const lists = elements(source, "num").map((list) => {
    const copy = output.xml(outputPath).importNode(list, true);
    setValue(copy, "numId", numberOf(copy, "numId") + listShift);
    const [format] = elements(copy, "abstractNumId");
    setValue(format, "val", numberOf(format, "val") + formatShift);
    return copy;
  });
  if (lastList) lastList.after(...lists);
  else target.append(...lists);
  mergeNamespaces(source, target);

  for (const item of roots.flatMap((root) => elements(root, "numId"))) {
    // Zero means "no list".
    if (numberOf(item, "val") > 0) setValue(item, "val", numberOf(item, "val") + listShift);
  }
}

/** Uses the styles of the base and keeps the ones that only the letterhead has. */
function mergeStyles(base, output) {
  const basePath = base.linkedPart(base.mainPart, "styles");
  if (!basePath) return;
  const styles = base.xml(basePath);
  const outputPath = output.linkedPart(output.mainPart, "styles");
  if (!outputPath) {
    const newPath = copyPart(base, output, basePath, new Map());
    output.setPart(newPath, styles);
    output.addRelationship(output.mainPart, `${REL_TYPE}/styles`, `/${newPath}`);
    return;
  }

  const idOf = (style) => style.getAttributeNS(NS.w, "styleId");
  const known = new Set(elements(styles, "style").map(idOf));
  const current = output.xml(outputPath);
  for (const style of elements(current, "style").filter((item) => !known.has(idOf(item)))) {
    const copy = styles.importNode(style, true);
    copy.removeAttributeNS(NS.w, "default");
    styles.documentElement.append(copy);
  }
  mergeNamespaces(current.documentElement, styles.documentElement);
  output.setPart(outputPath, styles);
}

/** Replaces the notes of the letterhead with the ones of the base. Returns the copied notes. */
function mergeNotes(base, output, type, copied, warnings) {
  const basePath = base.linkedPart(base.mainPart, type);
  if (!basePath) return [];
  const notes = base.xml(basePath);
  const outputPath = output.linkedPart(output.mainPart, type) ?? `word/${type}.xml`;

  if (!output.files.has(outputPath)) {
    output.copyContentType(outputPath, base, basePath);
    output.addRelationship(output.mainPart, `${REL_TYPE}/${type}`, `/${outputPath}`);
  }
  output.files.delete(relsPathOf(outputPath));
  output.documents.delete(relsPathOf(outputPath));
  output.setPart(outputPath, notes);
  const root = notes.documentElement;
  copyRelationships(base, basePath, output, outputPath, [root], copied, warnings);
  return [root];
}

/** The numbering style of the notes (1, 2, 3 or i, ii, iii) may be a setting of the base file. */
function copyNoteSettings(base, output) {
  const [from, to] = [base, output].map((pkg) => {
    const path = pkg.linkedPart(pkg.mainPart, "settings");
    return path && pkg.xml(path);
  });
  if (!from || !to) return;
  for (const name of ["footnotePr", "endnotePr"]) {
    const [source] = elements(from, name);
    const [target] = elements(to, name);
    const copy = source && to.importNode(source, true);
    if (target) target.replaceWith(...(copy ? [copy] : []));
    else if (copy) elements(to, "compat")[0]?.before(copy);
  }
}

/** In a section, "titlePg" must come before these elements. */
const AFTER_TITLE_PAGE = ["textDirection", "bidi", "rtlGutter", "docGrid", "printerSettings"];

/** Moves the header and the footer to the first section: the next sections inherit them. */
function moveLetterhead(page, firstSection) {
  const document = firstSection.ownerDocument;
  for (const name of ["footerReference", "headerReference"]) {
    for (const item of elements(page, name)) {
      firstSection.prepend(document.importNode(item, true));
      item.remove();
    }
  }
  const [titlePage] = elements(page, "titlePg");
  if (!titlePage) return;
  const next = [...firstSection.children].find((item) => AFTER_TITLE_PAGE.includes(item.localName));
  firstSection.insertBefore(document.importNode(titlePage, true), next ?? null);
  titlePage.remove();
}

/** Puts the base content in the letterhead. The last section keeps the page of the letterhead. */
function replaceBody(base, output) {
  const page = [...output.body.children].find((item) => item.localName === "sectPr");
  const content = [...base.body.children].filter((item) => item.localName !== "sectPr");
  const [firstSection] = content.flatMap((item) => elements(item, "sectPr"));
  if (firstSection && page) moveLetterhead(page, firstSection);
  output.body.replaceChildren(
    ...content.map((item) => output.body.ownerDocument.importNode(item, true)),
    ...(page ? [page] : []),
  );
}

function applyLetterhead(base, letterheadFiles, warnings) {
  const output = new Package(letterheadFiles);
  const copied = new Map();
  const baseRoot = base.xml(base.mainPart).documentElement;

  copyRelationships(
    base,
    base.mainPart,
    output,
    output.mainPart,
    [...base.body.children].filter((item) => item.localName !== "sectPr"),
    copied,
    warnings,
  );
  const notes = ["footnotes", "endnotes"].flatMap((type) =>
    mergeNotes(base, output, type, copied, warnings),
  );
  if (notes.length) copyNoteSettings(base, output);

  const stylesPath = base.linkedPart(base.mainPart, "styles");
  const styles = stylesPath ? [base.xml(stylesPath)] : [];
  mergeNumbering(base, output, [base.body, ...notes, ...styles], warnings);
  mergeStyles(base, output);
  mergeNamespaces(baseRoot, output.xml(output.mainPart).documentElement);
  replaceBody(base, output);
  return output;
}

/**
 * Builds the document of one municipality from the parts returned by openDocx().
 * `letterheadFiles` is null when the document has no letterhead.
 * `resolve` answers each placeholder with { value } or { reason }.
 * Returns { bytes, missing: Map(placeholder -> reason), warnings: Set }.
 */
export async function buildDocument(baseFiles, letterheadFiles, resolve) {
  const warnings = new Set();
  const base = new Package(baseFiles);
  cleanBase(base, warnings);
  const output = letterheadFiles ? applyLetterhead(base, letterheadFiles, warnings) : base;

  const missing = new Map();
  for (const document of textParts(output)) {
    for (const [key, reason] of replacePlaceholders(document, resolve)) missing.set(key, reason);
  }
  return { bytes: await output.toBytes(), missing, warnings };
}
