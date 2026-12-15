/**
 * Reads and writes ZIP files with the compression built into the browser.
 * A .docx is also a ZIP, so this module opens the letterhead package and every document.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const UTF8_FLAG = 0x0800;
const ENCRYPTED_FLAG = 0x0001;
const DEFLATED = 8;

/** Characters 128 to 255 of code page 850, used by Windows in Portuguese for names in a ZIP. */
const CP850 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤" +
  "ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ";

const encoder = new TextEncoder();

/** Windows does not say which encoding it used, so names that are not valid UTF-8 are CP850. */
function decodeName(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (byte) =>
      byte < 128 ? String.fromCharCode(byte) : CP850[byte - 128],
    ).join("");
  }
}

async function transform(data, stream) {
  return new Uint8Array(
    await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer(),
  );
}

function findDirectory(view) {
  for (let offset = view.byteLength - 22; offset >= 0; offset--) {
    if (view.getUint32(offset, true) === END_OF_DIRECTORY) {
      return { count: view.getUint16(offset + 10, true), start: view.getUint32(offset + 16, true) };
    }
  }
  throw new Error("não é um arquivo ZIP válido");
}

/** Returns a Map from file path to content (Uint8Array), without the folders. */
export async function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const directory = findDirectory(view);
  const files = new Map();

  let offset = directory.start;
  for (let index = 0; index < directory.count; index++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== CENTRAL_HEADER) {
      throw new Error("o arquivo ZIP está corrompido");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = decodeName(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) continue;
    if (flags & ENCRYPTED_FLAG) throw new Error("o arquivo está protegido por senha");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const content = bytes.slice(start, start + size);
    files.set(
      name,
      method === DEFLATED
        ? await transform(content, new DecompressionStream("deflate-raw"))
        : content,
    );
  }
  return files;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a binary header from [size in bytes, value] pairs. */
function header(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((total, [size]) => total + size, 0)));
  let offset = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    offset += size;
  }
  return new Uint8Array(view.buffer);
}

/** Builds a ZIP from a Map (or list of pairs) of file path to content (Uint8Array). */
export async function writeZip(files) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const contents = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  for (const [path, data] of files) {
    const name = encoder.encode(path);
    const compressed = await transform(data, new CompressionStream("deflate-raw"));
    const shared = [
      [2, 20],
      [2, UTF8_FLAG],
      [2, DEFLATED],
      [2, time],
      [2, date],
      [4, crc32(data)],
      [4, compressed.length],
      [4, data.length],
      [2, name.length],
      [2, 0],
    ];
    const local = header([[4, LOCAL_HEADER], ...shared]);
    const central = header([
      [4, CENTRAL_HEADER],
      [2, 20],
      ...shared,
      [2, 0],
      [2, 0],
      [2, 0],
      [4, 0],
      [4, offset],
    ]);
    contents.push(local, name, compressed);
    directory.push(central, name);
    offset += local.length + name.length + compressed.length;
    directorySize += central.length + name.length;
  }

  const count = directory.length / 2;
  const end = header([
    [4, END_OF_DIRECTORY],
    [4, 0],
    [2, count],
    [2, count],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);
  return new Uint8Array(await new Blob([...contents, ...directory, end]).arrayBuffer());
}
