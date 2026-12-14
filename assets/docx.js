/**
 * Opens Word documents.
 *
 * A .docx is a ZIP with XML parts. Each part may have a .rels file with its relationships, which
 * link the ids used in the XML (r:id) to other parts, such as images, headers and styles.
 */

import { readZip } from "./zip.js";

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
};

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
}

/** Opens a .docx and returns its parts. Throws when it is not a Word document. */
export async function openDocx(bytes) {
  const { files, body } = new Package(await readZip(bytes));
  return body && files;
}
