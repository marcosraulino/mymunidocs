/**
 * The page: keeps the state, draws it and calls the module that knows how to do each thing.
 * Every action changes `state` and calls render().
 */

import * as db from "./db.js";
import { findPlaceholders, openDocx } from "./docx.js";
import { checkPlaceholder, describeModels, matchLetterheads, readData } from "./placeholders.js";
import { readZip } from "./zip.js";

const $ = (id) => document.getElementById(id);

const state = {
  data: null, // what readData() returned
  letterheads: [], // [{ name, data }]
  choices: {}, // IBGE code -> letterhead chosen by hand ("" means none)
  base: null, // { name, files, placeholders }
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

  return state.data.municipalities.map((municipality) => {
    const found = matches.get(municipality.pk) ?? [];
    const choice = state.choices[municipality.ibgeCode];
    const isChosen = choice === "" || names.includes(choice);
    const mustChoose = !isChosen && found.length > 1;
    const automatic = found.length === 1 ? found[0] : "";
    return { municipality, letterhead: isChosen ? choice : automatic, mustChoose };
  });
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

function renderPlan() {
  $("plan").replaceChildren(
    ...buildPlan().map((row) =>
      create(
        "tr",
        {},
        create("td", {}, `${row.municipality.name}/${row.municipality.state}`),
        create("td", {}, createLetterheadSelect(row)),
      ),
    ),
  );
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
