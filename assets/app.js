/**
 * The page: keeps the state, draws it and calls the module that knows how to do each thing.
 * Every action changes `state` and calls render().
 */

import * as db from "./db.js";
import { buildDocument, findPlaceholders, openDocx } from "./docx.js";
import {
  checkPlaceholder,
  createResolver,
  describeModels,
  matchLetterheads,
  readData,
  simplify,
} from "./placeholders.js";
import { readZip, writeZip } from "./zip.js";

const $ = (id) => document.getElementById(id);

const state = {
  data: null, // what readData() returned
  letterheads: [], // [{ name, data }]
  choices: {}, // IBGE code -> letterhead chosen by hand ("" means none)
  base: null, // { name, files, placeholders }
  excluded: new Set(), // municipalities unchecked by the user
  isGenerating: false,
};

/** Creates an element. Text always enters as text, never as HTML. */
function create(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

function showStatus(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", isError);
}

const count = (total, singular, plural) => `${total} ${total === 1 ? singular : plural}`;

// 1. Municipality data

async function showStoredData() {
  const stored = await db.getData();
  state.data = null;
  if (!stored) {
    showStatus("data-status", "Nenhum dado salvo neste navegador.");
    return;
  }
  try {
    state.data = readData(stored.text);
  } catch (error) {
    showStatus(
      "data-status",
      `Os dados salvos não servem mais. Carregue o JSON novamente.\n${error.message}`,
      true,
    );
    return;
  }
  const { municipalities, recordCount } = state.data;
  showStatus(
    "data-status",
    `${count(municipalities.length, "município", "municípios")} e ` +
      `${count(recordCount, "registro", "registros")}, de ${stored.fileName}, ` +
      `carregado em ${stored.importedAt.toLocaleString("pt-BR")}.`,
  );
}

async function loadData([file]) {
  try {
    // Checked before replacing what is stored.
    const { text } = readData(await file.text());
    await db.saveData(text, file.name);
    db.requestPersistence();
    state.excluded.clear();
    await showStoredData();
  } catch (error) {
    showStatus("data-status", error.message, true);
  }
}

// 2. Letterheads

const isDocx = (name) => /\.docx$/i.test(name);
/** Files that Word ("~$name.docx") and macOS ("._name.docx") leave behind. */
const isLeftover = (path) => /(^|\/)(~\$|\._)/.test(path);
const readBytes = async (file) => new Uint8Array(await file.arrayBuffer());

/** The files chosen by the user, with the ones inside a .zip listed one by one. */
async function listFiles(files) {
  const found = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) found.push(...(await readZip(await readBytes(file))));
    else found.push([file.name, await readBytes(file)]);
  }
  return found.filter(([path]) => !isLeftover(path));
}

async function loadLetterheads(files) {
  try {
    const letterheads = new Map();
    const refused = [];
    for (const [path, data] of await listFiles(files)) {
      const name = path.split("/").at(-1);
      try {
        if (!isDocx(name)) throw new Error("não é um arquivo .docx");
        if (letterheads.has(name)) throw new Error("há outro arquivo com este nome");
        await openDocx(data);
        letterheads.set(name, { name, data });
      } catch (error) {
        refused.push(`${name}: ${error.message}.`);
      }
    }
    if (!letterheads.size) {
      throw new Error(["Nenhum timbre válido foi encontrado.", ...refused].join("\n"));
    }
    await db.saveLetterheads([...letterheads.values()]);
    db.requestPersistence();
    await readStoredLetterheads();
    showLetterheadStatus(refused);
  } catch (error) {
    showStatus("letterhead-status", `Os timbres não foram carregados.\n${error.message}`, true);
  }
}

async function readStoredLetterheads() {
  state.letterheads = await db.getLetterheads();
  state.choices = await db.getChoices();
}

const letterheadNames = () => state.letterheads.map(({ name }) => name);

function showLetterheadStatus(refused = []) {
  const total = state.letterheads.length;
  const lines = [
    total ? `${count(total, "timbre salvo", "timbres salvos")}.` : "Nenhum timbre salvo.",
  ];
  if (refused.length) lines.push("Recusados:", ...refused);
  if (state.data) {
    const { unmatched } = matchLetterheads(state.data.municipalities, letterheadNames());
    if (unmatched.length) lines.push("Sem município correspondente:", ...unmatched);
  }
  showStatus("letterhead-status", lines.join("\n"), lines.length > 1);
}

// 3. Base document

async function loadBase([file]) {
  try {
    const files = await openDocx(await readBytes(file));
    const name = file.name.replace(/\.docx$/i, "");
    state.base = { name, files, placeholders: findPlaceholders(files) };
  } catch (error) {
    state.base = null;
    showStatus("base-status", `O documento não foi carregado: ${error.message}.`, true);
  }
}

/** Placeholders that no municipality can fill with this JSON. They block the generation. */
function findProblems() {
  if (!state.base || !state.data) return [];
  return state.base.placeholders
    .map((placeholder) => [placeholder, checkPlaceholder(state.data, placeholder)])
    .filter(([, problem]) => problem);
}

function renderBase() {
  if (state.base) {
    const { name, placeholders } = state.base;
    const problems = findProblems().map(([key, problem]) => `{{${key}}}: ${problem}.`);
    const lines = [`${name}: ${count(placeholders.length, "placeholder", "placeholders")}.`];
    if (problems.length) lines.push("Corrija para poder gerar:", ...problems);
    showStatus("base-status", lines.join("\n"), problems.length > 0);
  }
  const models = state.data ? describeModels(state.data) : [];
  $("models").replaceChildren(
    ...models.flatMap(({ name, fields }) => [
      create("dt", {}, name),
      create(
        "dd",
        {},
        fields.map((field) => field.name + (field.target ? ` → ${field.target}` : "")).join(", "),
      ),
    ]),
  );
}

// 4. Review and generation

/** One row per municipality, with its letterhead and everything the table shows. */
function buildPlan() {
  if (!state.data) return [];
  const names = letterheadNames();
  const { matches } = matchLetterheads(state.data.municipalities, names);
  const blocked = new Set(findProblems().map(([placeholder]) => placeholder));
  const placeholders = state.base?.placeholders.filter((key) => !blocked.has(key)) ?? [];

  return state.data.municipalities.map((municipality) => {
    const found = matches.get(municipality.pk) ?? [];
    const choice = state.choices[municipality.ibgeCode];
    const isChosen = choice === "" || names.includes(choice);
    const mustChoose = !isChosen && found.length > 1;
    const automatic = found.length === 1 ? found[0] : "";
    const resolve = createResolver(state.data, municipality, $("date").value);
    return {
      municipality,
      letterhead: isChosen ? choice : automatic,
      mustChoose,
      included: !mustChoose && !state.excluded.has(municipality.pk),
      pending: placeholders
        .map((placeholder) => [placeholder, resolve(placeholder).reason])
        .filter(([, reason]) => reason)
        .map(([placeholder, reason]) => `{{${placeholder}}}: ${reason}`),
    };
  });
}

/** Rows whose name or state has every word typed in the search. */
function filterRows(rows) {
  const words = simplify($("search").value).split(" ");
  return rows.filter(({ municipality: { name, state: uf } }) =>
    words.every((word) => simplify(`${name} ${uf}`).includes(word)),
  );
}

function includeRows(rows, isIncluded) {
  for (const { municipality, mustChoose } of rows) {
    if (mustChoose) continue;
    if (isIncluded) state.excluded.delete(municipality.pk);
    else state.excluded.add(municipality.pk);
  }
  render();
}

function createLetterheadSelect({ municipality, letterhead, mustChoose }) {
  const select = create(
    "select",
    { ariaLabel: `Timbre de ${municipality.name}` },
    ...(mustChoose ? [new Option("Escolha um timbre", "?")] : []),
    new Option("Sem timbre", ""),
    ...letterheadNames().map((name) => new Option(name)),
  );
  select.value = mustChoose ? "?" : letterhead;
  select.addEventListener("change", async () => {
    state.choices[municipality.ibgeCode] = select.value;
    await db.saveChoices(state.choices);
    render();
  });
  return select;
}

function createRow(row) {
  const { name, state: uf } = row.municipality;
  const checkbox = create("input", {
    type: "checkbox",
    checked: row.included,
    disabled: row.mustChoose,
    ariaLabel: `Gerar para ${name}`,
  });
  checkbox.addEventListener("change", () => includeRows([row], checkbox.checked));
  return create(
    "tr",
    {},
    create("td", {}, checkbox),
    create("td", {}, `${name}/${uf}`),
    create("td", {}, createLetterheadSelect(row)),
    create("td", { className: "pending" }, row.pending.join("\n")),
  );
}

function describeSelection(rows) {
  const included = rows.filter((row) => row.included);
  const plain = included.filter((row) => !row.letterhead).length;
  const undecided = rows.filter((row) => row.mustChoose).length;
  return [
    `${included.length} de ${count(rows.length, "município marcado", "municípios marcados")}`,
    plain && `${plain} sem timbre`,
    undecided && `${undecided} com timbre a escolher`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function renderPlan() {
  const rows = buildPlan();
  const shown = filterRows(rows);
  const selectable = shown.filter((row) => !row.mustChoose);
  const included = selectable.filter((row) => row.included).length;
  const total = rows.filter((row) => row.included).length;

  $("plan").replaceChildren(...shown.map(createRow));
  $("summary").textContent = describeSelection(rows);
  $("select-all").checked = included > 0 && included === selectable.length;
  $("select-all").indeterminate = included > 0 && included < selectable.length;
  $("generate").textContent = `Gerar ${count(total, "documento", "documentos")}`;
  $("generate").disabled =
    state.isGenerating ||
    !state.base ||
    !$("date").value ||
    total === 0 ||
    findProblems().length > 0;
}

/** Windows does not accept these characters in file names. */
const safeName = (text) => text.replace(/[\\/:*?"<>|]/g, "-");

function download(bytes, fileName) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  create("a", { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function generateDocument({ municipality, letterhead }) {
  const file = state.letterheads.find(({ name }) => name === letterhead);
  const resolve = createResolver(state.data, municipality, $("date").value);
  return buildDocument(state.base.files, file ? await openDocx(file.data) : null, resolve);
}

async function generate() {
  const documents = new Map();
  const notes = [];
  const rows = buildPlan().filter((row) => row.included);
  state.isGenerating = true;
  render();

  for (const [index, row] of rows.entries()) {
    const { name, state: uf } = row.municipality;
    showStatus("generate-status", `Gerando ${index + 1} de ${rows.length}: ${name}/${uf}`);
    try {
      const { bytes, missing, warnings } = await generateDocument(row);
      documents.set(safeName(`${state.base.name} - ${name} ${uf}.docx`), bytes);
      for (const [key, reason] of missing) notes.push(`${name}/${uf}: {{${key}}}: ${reason}`);
      for (const warning of warnings) notes.push(`${name}/${uf}: ${warning}`);
    } catch (error) {
      notes.push(`${name}/${uf}: documento NÃO gerado (${error.message})`);
    }
  }

  if (documents.size) {
    download(await writeZip(documents), safeName(`${state.base.name} - ${$("date").value}.zip`));
  }
  state.isGenerating = false;
  render();
  const lines = [`${count(documents.size, "documento gerado", "documentos gerados")}.`];
  if (notes.length) lines.push("Pendências:", ...notes);
  showStatus("generate-status", lines.join("\n"), notes.length > 0);
}

// Page

function render() {
  renderBase();
  renderPlan();
}

/** Connects a file field and its drop area to the function that reads the files. */
function connectFileField(id, load) {
  const input = $(id);
  const dropzone = input.closest("label");
  const handle = async (files) => {
    if (!files.length) return;
    await load([...files]);
    render();
  };
  input.addEventListener("change", async () => {
    await handle(input.files);
    input.value = ""; // lets the user choose the same file again
  });
  dropzone.addEventListener("drop", (event) => handle(event.dataTransfer.files));
  for (const type of ["dragover", "dragleave", "drop"]) {
    dropzone.addEventListener(type, () =>
      dropzone.classList.toggle("dragging", type === "dragover"),
    );
  }
}

// Without this, a file dropped outside the areas would replace the page.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (event) => event.preventDefault());
}

connectFileField("data-file", async (files) => {
  await loadData(files);
  showLetterheadStatus();
});
connectFileField("letterhead-file", loadLetterheads);
connectFileField("base-file", loadBase);

const now = new Date();
now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
$("date").value = now.toISOString().slice(0, 10);
$("date").addEventListener("change", render);
$("search").addEventListener("input", render);
$("select-all").addEventListener("change", (event) =>
  includeRows(filterRows(buildPlan()), event.target.checked),
);
$("generate").addEventListener("click", generate);

$("clear").addEventListener("click", async () => {
  if (!confirm("Apagar os dados, os timbres e as escolhas salvos neste navegador?")) return;
  await db.clearAll();
  await start();
});

async function start() {
  await showStoredData();
  await readStoredLetterheads();
  showLetterheadStatus();
  render();
}

try {
  await start();
} catch (error) {
  showStatus("data-status", `O navegador não permitiu salvar dados: ${error.message}`, true);
}
