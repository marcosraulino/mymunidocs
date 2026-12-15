/**
 * Reads the data exported from MyMuniBase and works out what each municipality needs from it.
 *
 * A placeholder is a path through the exported data, starting at the municipality of the document:
 *   {{municipality.name}}
 *   {{publicbody[kind=city_hall].cnpj}}
 *   {{publicbody.appointment[end_date=][position.name=Prefeito(a)].public_official.name}}
 *
 * Each part is a field of the current record, a link to follow or a model that points to the
 * current record. [field=value] filters the records and [field=] keeps the ones without a value.
 */

const ROOT_MODEL = "municipality";
const ROOT_FIELDS = ["name", "state", "ibge_code"];
/** Django internal apps. auth.user, for example, carries password hashes. */
const IGNORED_APPS = ["auth", "admin", "sessions", "contenttypes"];
const MAX_PROBLEMS_SHOWN = 10;

/** Lowercase text without accents, with every other character turned into a single space. */
export function simplify(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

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

/** Models and fields of the loaded data, with the model each field points to, for the help. */
export function describeModels({ models }) {
  return [...models.values()].map(({ name, fields }) => ({
    name,
    fields: [...fields].map((field) => ({
      name: field,
      target: targetModel(models, field)?.name ?? null,
    })),
  }));
}

// Placeholders

const MONTHS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** Placeholders filled with the date chosen on the page (yyyy-mm-dd) instead of the data. */
const DATE_PLACEHOLDERS = {
  data: (date) => date.split("-").reverse().join("/"),
  data_extenso: (date) => {
    const [year, month, day] = date.split("-").map(Number);
    return `${day === 1 ? "1º" : day} de ${MONTHS[month - 1]} de ${year}`;
  },
  data_ano: (date) => date.slice(0, 4),
};

/** "publicbody[kind=city_hall].cnpj" -> [{ name, filters: [{ path, value }], text }] or null. */
function parsePath(placeholder) {
  const parts = placeholder.match(/(?:\[[^\]]*\]|[^.[\]])+/g) ?? [];
  if (parts.join(".") !== placeholder) return null;

  const path = [];
  for (const text of parts) {
    const match = text.match(/^(\w+)((?:\[[\w.]+=[^\]]*\])*)$/);
    if (!match) return null;
    const filters = [...match[2].matchAll(/\[([\w.]+)=([^\]]*)\]/g)].map(([, field, value]) => ({
      path: field
        .toLowerCase()
        .split(".")
        .map((name) => ({ name, filters: [] })),
      value: simplify(value),
    }));
    path.push({ name: match[1].toLowerCase(), filters, text });
  }
  return path.length ? path : null;
}

const fieldsPointingTo = (models, from, to) =>
  [...models.get(from).fields].filter((field) => targetModel(models, field)?.name === to);

/**
 * What `name` means for a record of `model`: a plain value, one linked record or the many records
 * that point to it. `model` is null at the start of a path, where only the municipality itself or
 * a model that points to it can come.
 */
function interpret(models, model, name) {
  if (model === null && name === ROOT_MODEL) return { kind: "self", model: ROOT_MODEL };
  if (model !== null && models.get(model).fields.has(name)) {
    const target = targetModel(models, name);
    return target ? { kind: "one", model: target.name } : { kind: "value" };
  }
  if (models.has(name) && fieldsPointingTo(models, name, model ?? ROOT_MODEL).length) {
    return { kind: "many", model: name };
  }
  return null;
}

function checkPath(models, path, start) {
  let model = start;
  for (const [index, { name, filters }] of path.entries()) {
    const next = interpret(models, model, name);
    if (!next) {
      return model === null
        ? `"${name}" não é um model ligado ao município (comece, por exemplo, por "municipality.")`
        : `"${model}" não tem "${name}"`;
    }
    if (next.kind === "value") {
      if (filters.length) return `"${name}" é um valor e não aceita filtro`;
      return index === path.length - 1 ? null : `"${name}" é um valor; nada pode vir depois dele`;
    }
    for (const filter of filters) {
      const problem = checkPath(models, filter.path, next.model);
      if (problem) return problem;
    }
    model = next.model;
  }
  return `falta dizer qual campo de "${model}" usar no fim`;
}

/**
 * Checks a placeholder against the models and fields of the data, not against the values.
 * Returns the problem, or null when the data has everything the placeholder asks for.
 */
export function checkPlaceholder({ models }, placeholder) {
  if (Object.hasOwn(DATE_PLACEHOLDERS, placeholder.toLowerCase())) return null;
  const path = parsePath(placeholder);
  return path ? checkPath(models, path, null) : "escrita inválida (veja os exemplos na ajuda)";
}

function nextRecords(models, records, { kind, model }, name) {
  if (kind === "self") return records;
  if (kind === "one") {
    const { records: targets } = models.get(model);
    return records.map(({ fields }) => targets.get(fields[name])).filter(Boolean);
  }
  const fields = fieldsPointingTo(models, model, records[0].model);
  const keys = new Set(records.map(({ pk }) => pk));
  return [...models.get(model).records.values()].filter((record) =>
    fields.some((field) => keys.has(record.fields[field])),
  );
}

/** Follows a path that has already been checked. Returns { values } or { empty: path part }. */
function follow(models, start, path, fromRoot) {
  let records = [start];
  for (const [index, part] of path.entries()) {
    const model = fromRoot && index === 0 ? null : records[0].model;
    const next = interpret(models, model, part.name);
    if (next.kind === "value") return { values: records.map(({ fields }) => fields[part.name]) };

    records = [...new Set(nextRecords(models, records, next, part.name))].filter((record) =>
      part.filters.every(({ path: filterPath, value }) => {
        const { values = [] } = follow(models, record, filterPath, false);
        return values.some((found) => simplify(found) === value);
      }),
    );
    if (!records.length) return { empty: part };
  }
  return { values: [] };
}

/** MyMuniBase stores CNPJ and CPF without punctuation; documents show them with it. */
function formatValue(field, value) {
  if (field === "cnpj") {
    return value.replace(/^(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  }
  if (field === "cpf") return value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return value;
}

/**
 * Returns the function that answers the placeholders of one municipality:
 * { value } when there is exactly one value, or { reason } when there is none or more than one.
 */
export function createResolver(data, municipality, date) {
  const root = data.models.get(ROOT_MODEL).records.get(municipality.pk);

  const findValue = (placeholder) => {
    const dateKey = placeholder.toLowerCase();
    if (Object.hasOwn(DATE_PLACEHOLDERS, dateKey)) {
      return { value: DATE_PLACEHOLDERS[dateKey](date) };
    }
    const problem = checkPlaceholder(data, placeholder);
    if (problem) return { reason: problem };

    const path = parsePath(placeholder);
    const { values, empty } = follow(data.models, root, path, true);
    if (empty) return { reason: `nenhum registro para "${empty.text}"` };
    if (values.length > 1) {
      return { reason: `${values.length} registros servem; acrescente um filtro [campo=valor]` };
    }
    const field = path.at(-1).name;
    if (values[0] == null || values[0] === "") return { reason: `"${field}" está vazio` };
    return { value: formatValue(field, String(values[0])) };
  };

  return (placeholder) => {
    const result = findValue(placeholder);
    const isUpperCase = placeholder === placeholder.toUpperCase();
    return isUpperCase && result.value ? { value: result.value.toUpperCase() } : result;
  };
}

// Letterheads

/** Municipalities a letterhead file name may refer to. */
function findMunicipalities(municipalities, fileName) {
  const codes = fileName.match(/(?<!\d)\d{7}(?!\d)/g) ?? [];
  const byCode = municipalities.filter(({ ibgeCode }) => codes.includes(ibgeCode));
  if (byCode.length) return byCode;

  const text = ` ${simplify(fileName.replace(/\.docx$/i, ""))} `;
  const byName = municipalities.filter(({ name }) => text.includes(` ${simplify(name)} `));
  // "Santa Rita do Sapucaí" also contains "Santa Rita": the longest name wins.
  const longest = Math.max(...byName.map(({ name }) => simplify(name).length));
  const best = byName.filter(({ name }) => simplify(name).length === longest);
  if (best.length < 2) return best;
  // Same name in different states: the state in the file name decides.
  return best.filter(({ state }) => text.includes(` ${state.toLowerCase()} `));
}

/**
 * Matches each letterhead file to a municipality using only the file name.
 * Returns { matches: Map(municipality pk -> file names), unmatched: file names }.
 */
export function matchLetterheads(municipalities, fileNames) {
  const matches = new Map();
  const unmatched = [];
  for (const fileName of fileNames) {
    const found = findMunicipalities(municipalities, fileName.split("/").at(-1));
    if (found.length === 1) {
      matches.set(found[0].pk, [...(matches.get(found[0].pk) ?? []), fileName]);
    } else {
      unmatched.push(fileName);
    }
  }
  return { matches, unmatched };
}
