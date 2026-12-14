/** Files used by the tests. Everything is created in memory, with fictitious data. */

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
