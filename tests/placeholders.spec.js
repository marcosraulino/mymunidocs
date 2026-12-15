import { expect, test } from "@playwright/test";
import {
  checkPlaceholder,
  createResolver,
  describeModels,
  readData,
} from "../assets/placeholders.js";
import { createExport } from "./helpers.js";

const MAYOR = "publicbody.appointment[end_date=][position.name=Prefeito(a)].public_official";
const data = readData(JSON.stringify(createExport()));
const [campinas, niteroi] = data.municipalities;
const answer = (placeholder, municipality = campinas, date = "2026-12-01") =>
  createResolver(data, municipality, date)(placeholder);

for (const [placeholder, value] of [
  ["municipality.name", "Campinas"],
  ["Municipality.Name", "Campinas"],
  ["MUNICIPALITY.NAME", "CAMPINAS"],
  ["publicbody[kind=city_hall].cnpj", "11.222.333/0001-81"],
  ["publicbody[kind=city_council].cnpj", "12.ABC.345/01DE-35"],
  ["publicbody[kind=CITY HALL].municipality.ibge_code", "3509502"],
  [`${MAYOR}.name`, "Ana Beatriz Lima"],
  [`${MAYOR}.name`.toUpperCase(), "ANA BEATRIZ LIMA"],
  [`${MAYOR}.cpf`, "529.982.247-25"],
  ["data", "01/12/2026"],
  ["data_extenso", "1º de dezembro de 2026"],
  ["data_ano", "2026"],
]) {
  test(`fills {{${placeholder}}}`, () => {
    expect(answer(placeholder)).toEqual({ value });
  });
}

test("answers for the municipality of the document", () => {
  expect(answer(`${MAYOR}.name`, niteroi)).toEqual({ value: "Marcos Antônio Reis" });
});

for (const [placeholder, municipality, reason] of [
  ["publicbody[kind=city_hall].cnpj", niteroi, '"cnpj" está vazio'],
  ["publicbody[kind=autarchy].cnpj", campinas, 'nenhum registro para "publicbody[kind=autarchy]"'],
  ["publicbody.cnpj", campinas, "2 registros servem; acrescente um filtro [campo=valor]"],
]) {
  test(`explains why {{${placeholder}}} has no value in ${municipality.name}`, () => {
    expect(answer(placeholder, municipality)).toEqual({ reason });
  });
}

for (const [placeholder, problem] of [
  ["municipality.mayor", '"municipality" não tem "mayor"'],
  ["publicbody[type=city_hall].cnpj", '"publicbody" não tem "type"'],
  ["municipality", 'falta dizer qual campo de "municipality" usar no fim'],
  ["municipality.name.first", '"name" é um valor; nada pode vir depois dele'],
  ["municipality.name[state=SP]", '"name" é um valor e não aceita filtro'],
  ["municipality..name", "escrita inválida (veja os exemplos na ajuda)"],
  ["publicbody[kind].cnpj", "escrita inválida (veja os exemplos na ajuda)"],
]) {
  test(`reports the problem of {{${placeholder}}}`, () => {
    expect(checkPlaceholder(data, placeholder)).toBe(problem);
  });
}

test("requires a path that starts at the municipality", () => {
  expect(checkPlaceholder(data, "name")).toContain("não é um model ligado ao município");
  expect(checkPlaceholder(data, "position.name")).toContain("não é um model ligado ao município");
});

test("describes the models for the help", () => {
  expect(describeModels(data).find(({ name }) => name === "publicbody").fields).toEqual([
    { name: "municipality", target: "municipality" },
    { name: "kind", target: null },
    { name: "cnpj", target: null },
  ]);
});
