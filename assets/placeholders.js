/**
 * Reads the data exported from MyMuniBase and works out what each municipality needs from it.
 */

const ROOT_MODEL = "municipality";
const ROOT_FIELDS = ["name", "state", "ibge_code"];
/** Django internal apps. auth.user, for example, carries password hashes. */
const IGNORED_APPS = ["auth", "admin", "sessions", "contenttypes"];
const MAX_PROBLEMS_SHOWN = 10;

export class DataError extends Error {
  constructor(problems) {
    const hidden = problems.length - MAX_PROBLEMS_SHOWN;
    const lines = problems.slice(0, MAX_PROBLEMS_SHOWN);
    if (hidden > 0) lines.push(`... e mais ${hidden}.`);
    super(`O arquivo não pode ser usado:\n${lines.join("\n")}`);
    this.name = "DataError";
  }
}

/** Model a field points to ("public_body" -> "publicbody"), or undefined for a plain field. */
function targetModel(models, field) {
  return models.get(field.replaceAll("_", ""));
}

function parseRecords(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new DataError(["O arquivo não é um JSON válido."]);
  }
  if (!Array.isArray(list)) {
    throw new DataError(["O arquivo não é uma lista, como a gerada pelo dumpdata."]);
  }
  return list.filter((item) => !IGNORED_APPS.includes(String(item?.model).split(".")[0]));
}

/** Groups the records by model name: "municipalities.publicbody" becomes "publicbody". */
function groupByModel(list, problems) {
  const models = new Map();
  list.forEach((item, index) => {
    if (typeof item?.model !== "string" || item.pk == null || !item.fields) {
      problems.push(`Item ${index + 1}: precisa ter "model", "pk" e "fields".`);
      return;
    }
    const name = item.model.split(".").at(-1);
    if (!models.has(name)) models.set(name, { name, fields: new Set(), records: new Map() });
    const model = models.get(name);
    if (model.records.has(item.pk)) {
      problems.push(`${item.model}: o registro ${item.pk} está repetido.`);
      return;
    }
    for (const field of Object.keys(item.fields)) model.fields.add(field);
    model.records.set(item.pk, { model: name, pk: item.pk, fields: item.fields });
  });
  return models;
}

function checkMunicipalities(models, problems) {
  const root = models.get(ROOT_MODEL);
  if (!root) {
    problems.push(`O arquivo não tem municípios (model "${ROOT_MODEL}").`);
    return;
  }
  const missing = ROOT_FIELDS.filter((field) => !root.fields.has(field));
  if (missing.length) problems.push(`Faltam campos nos municípios: ${missing.join(", ")}.`);

  const codes = new Set();
  for (const { fields } of root.records.values()) {
    if (codes.has(fields.ibge_code)) problems.push(`Código IBGE ${fields.ibge_code} repetido.`);
    codes.add(fields.ibge_code);
  }
}

function checkLinks(models, problems) {
  for (const model of models.values()) {
    for (const field of model.fields) {
      const target = targetModel(models, field);
      if (!target) continue;
      for (const { pk, fields } of model.records.values()) {
        if (fields[field] != null && !target.records.has(fields[field])) {
          problems.push(
            `${model.name} ${pk}: "${field}" aponta para o registro ${fields[field]}, que não está no arquivo.`,
          );
        }
      }
    }
  }
}

/**
 * Reads the text of a dumpdata file and returns { models, municipalities, recordCount, text }.
 * `text` is what should be stored: the same data without the Django internal apps.
 * Throws a DataError listing the problems when the file cannot be used.
 */
export function readData(text) {
  const list = parseRecords(text);
  const problems = [];
  const models = groupByModel(list, problems);
  checkMunicipalities(models, problems);
  checkLinks(models, problems);
  if (problems.length) throw new DataError(problems);

  const municipalities = [...models.get(ROOT_MODEL).records.values()]
    .map(({ pk, fields }) => ({
      pk,
      name: fields.name,
      state: fields.state,
      ibgeCode: fields.ibge_code,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.state.localeCompare(b.state));
  return { models, municipalities, recordCount: list.length, text: JSON.stringify(list) };
}
