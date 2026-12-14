/** Serves the project folder at http://localhost:8080, for development only. */

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";

const PORT = 8080;
const ROOT = new URL("../", import.meta.url);
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
};

const server = createServer(async (request, response) => {
  // The URL class resolves any "..", so a request never leaves the project folder.
  const { pathname } = new URL(request.url, "http://localhost");
  const path = pathname === "/" ? "/index.html" : pathname;
  try {
    const content = await readFile(new URL(`.${path}`, ROOT));
    response.writeHead(200, {
      "Content-Type": `${TYPES[extname(path)] ?? "application/octet-stream"}; charset=utf-8`,
      // The browser always asks for the current version of each file.
      "Cache-Control": "no-store",
    });
    response.end(content);
  } catch {
    response.writeHead(404).end();
  }
});

server.listen(PORT, "localhost", () => console.log(`MyMuniDocs: http://localhost:${PORT}`));
