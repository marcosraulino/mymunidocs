import { expect, test } from "@playwright/test";
import { matchLetterheads } from "../assets/placeholders.js";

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
