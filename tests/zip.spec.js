import { expect, test } from "@playwright/test";
import { readZip, writeZip } from "../assets/zip.js";

const bytes = (text) => new TextEncoder().encode(text);

test("reads back what it wrote, including accents", async () => {
  const files = new Map([
    ["timbres/Timbre - Niterói.docx", bytes("conteúdo")],
    ["vazio.txt", bytes("")],
  ]);

  expect(await readZip(await writeZip(files))).toEqual(files);
});

test("reads the names written by Windows in Portuguese", async () => {
  const zip = await writeZip([["Niter?i.docx", bytes("a")]]);
  // In code page 850, "ó" is the byte 0xA2. The name appears twice in a ZIP.
  const withCp850 = zip.map((byte) => (byte === "?".charCodeAt(0) ? 0xa2 : byte));

  expect([...(await readZip(withCp850)).keys()]).toEqual(["Niterói.docx"]);
});

test("refuses a file that is not a ZIP", async () => {
  await expect(readZip(bytes("um arquivo de texto qualquer"))).rejects.toThrow(
    "não é um arquivo ZIP válido",
  );
});

test("refuses a ZIP with a password", async () => {
  const zip = await writeZip([["a.txt", bytes("a")]]);
  const directory = zip.findIndex(
    (byte, index) => byte === 0x50 && zip[index + 2] === 0x01 && zip[index + 3] === 0x02,
  );
  zip[directory + 8] |= 1;

  await expect(readZip(zip)).rejects.toThrow("protegido por senha");
});
