import { expect, test } from "@playwright/test";
import { readData } from "../assets/placeholders.js";
import { createExport } from "./helpers.js";

const read = (records) => readData(JSON.stringify(records));

test("lists the municipalities in alphabetical order", () => {
  const { municipalities, recordCount } = read(createExport());

  expect(municipalities).toEqual([
    { pk: 2, name: "Campinas", state: "SP", ibgeCode: "3509502" },
    { pk: 1, name: "Niterói", state: "RJ", ibgeCode: "3303302" },
  ]);
  expect(recordCount).toBe(12);
});

test("discards the Django internal apps", () => {
  const user = { model: "auth.user", pk: 1, fields: { password: "pbkdf2_sha256$segredo" } };
  const { models, text } = read([user, ...createExport()]);

  expect(models.has("user")).toBe(false);
  expect(text).not.toContain("segredo");
});

test("accepts models and fields that the code does not know", () => {
  const records = createExport();
  records.push({ model: "municipalities.contract", pk: 1, fields: { municipality: 1, value: 10 } });

  expect(read(records).models.get("contract").records.size).toBe(1);
});

for (const [problem, change, message] of [
  ["an empty list", () => [], 'O arquivo não tem municípios (model "municipality").'],
  ["an object", () => ({}), "O arquivo não é uma lista"],
  ["an item without fields", (all) => [...all, { model: "a.b", pk: 1 }], "Item 13: precisa ter"],
  ["a repeated record", (all) => [...all, all[0]], "o registro 1 está repetido"],
  [
    "a missing field",
    (all) => all.map((item) => ({ ...item, fields: { ...item.fields, state: undefined } })),
    "Faltam campos nos municípios: state.",
  ],
  [
    "a repeated IBGE code",
    (all) => [...all, { ...all[0], pk: 9 }],
    "Código IBGE 3303302 repetido.",
  ],
  [
    "a link to a record that is not in the file",
    (all) => all.map((item) => ({ ...item, fields: { ...item.fields, position: 99 } })),
    'appointment 1: "position" aponta para o registro 99, que não está no arquivo.',
  ],
]) {
  test(`refuses ${problem}`, () => {
    expect(() => read(change(createExport()))).toThrow(message);
  });
}

test("refuses a file that is not JSON", () => {
  expect(() => readData("nome;uf")).toThrow("O arquivo não é um JSON válido.");
});

test("shows only the first problems of a long list", () => {
  const records = Array.from({ length: 15 }, () => ({}));

  expect(() => read(records)).toThrow("... e mais 6.");
});
