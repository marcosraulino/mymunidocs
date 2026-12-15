/**
 * The only module that talks to IndexedDB.
 *
 * A single object store holds three values, each one replaced without touching the others:
 *   dados     { text, fileName, importedAt }: the exported JSON, kept as text
 *   timbres   [{ name, data: Uint8Array }]: the letterhead files
 *   escolhas  { [IBGE code]: file name }: letterheads chosen by hand ("" means none)
 *
 * The store does not depend on the shape of the JSON, so the database never needs a new version.
 */

const DB_NAME = "mymunidocs";
const STORE = "items";

const asPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let connection;

function openDatabase() {
  if (!connection) {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    connection = asPromise(request);
  }
  return connection;
}

async function read(key) {
  const db = await openDatabase();
  return asPromise(db.transaction(STORE).objectStore(STORE).get(key));
}

async function write(action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export const getData = () => read("dados");
export const saveData = (text, fileName) =>
  write((store) => store.put({ text, fileName, importedAt: new Date() }, "dados"));

export const getLetterheads = async () => (await read("timbres")) ?? [];
export const saveLetterheads = (letterheads) => write((store) => store.put(letterheads, "timbres"));

export const getChoices = async () => (await read("escolhas")) ?? {};
export const saveChoices = (choices) => write((store) => store.put(choices, "escolhas"));

export const clearAll = () => write((store) => store.clear());

/**
 * Asks the browser not to delete the stored data when the disk is full. The browser may refuse,
 * and the app works the same way, so nobody waits for the answer.
 */
export async function requestPersistence() {
  try {
    await navigator.storage.persist();
  } catch {
    // Not supported: the data stays subject to the browser's own cleaning rules.
  }
}
