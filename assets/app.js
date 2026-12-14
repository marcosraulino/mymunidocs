/**
 * The page: keeps the state, draws it and calls the module that knows how to do each thing.
 */

import * as db from "./db.js";
import { readData } from "./placeholders.js";

const $ = (id) => document.getElementById(id);

const state = {
  data: null, // what readData() returned
};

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

// Page

/** Connects a file field and its drop area to the function that reads the files. */
function connectFileField(id, load) {
  const input = $(id);
  const dropzone = input.closest("label");
  const handle = async (files) => {
    if (files.length) await load([...files]);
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

connectFileField("data-file", loadData);

$("clear").addEventListener("click", async () => {
  if (!confirm("Apagar os dados que o MyMuniDocs salvou neste navegador?")) return;
  await db.clearAll();
  await showStoredData();
});

try {
  await showStoredData();
} catch (error) {
  showStatus("data-status", `O navegador não permitiu salvar dados: ${error.message}`, true);
}
