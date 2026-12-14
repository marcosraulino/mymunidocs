# MyMuniDocs

> One document, every client municipality.

Static web app that generates the same Word document for every municipality served by a service
provider — legal consulting, accounting, public management and related fields — with the data
and the letterhead of each one. The data comes from a file exported from
[MyMuniBase](https://github.com/marcosraulino/mymunibase), and no file ever leaves the browser.

## Project status

Under development.

## Tech stack

- HTML, CSS and JavaScript modules, without frameworks, libraries or a build step
- IndexedDB to keep the data in the browser
- [Node.js](https://nodejs.org/) (managed by [fnm](https://github.com/Schniz/fnm)), only for
  development
- [Biome](https://biomejs.dev/) for linting and formatting
- [Playwright](https://playwright.dev/) for the tests

## How to use

1. **Municipality data.** Export the data from MyMuniBase and choose the file in step 1:

   ```bash
   uv run python manage.py dumpdata municipalities -o dados.json
   ```

   The only fixed requirement is the `municipality` model with `name`, `state` and `ibge_code`.
   Every other model and field is read from the file itself. A file with problems is refused, and
   the data already stored is kept.
2. **Letterheads (optional).** Choose a `.zip` with one `.docx` per municipality, or several
   `.docx` files. Each file needs the header and the footer of the municipality, and its name must
   have the name or the IBGE code of the municipality, such as `Timbre - Campinas.docx` or
   `3509502.docx`. The letterhead of each municipality can also be chosen by hand, including none.

## Personal data

The exported file may have CPF numbers and addresses. Everything stays in your browser, **without
encryption**: anyone who uses the same browser can read it. Use the **Apagar dados do MyMuniDocs**
button when you finish on a shared computer. The browser may also delete stored data, so keep the
original files. Never commit real data: `.gitignore` blocks `.json`, `.zip` and `.docx` files.

## Getting started

Requirements: [Git](https://git-scm.com/) and [fnm](https://github.com/Schniz/fnm). Node.js is only
needed to change the project, never to use the app.

```bash
git clone https://github.com/marcosraulino/mymunidocs.git
cd mymunidocs
fnm use --install-if-missing
npm ci
npm run serve
```

Open <http://localhost:8080>. The page does not work when `index.html` is opened directly from the
disk, because browsers only load JavaScript modules from a server.

## Running tests

```bash
npx playwright install chromium --only-shell
npm test
```

## Code quality

```bash
npm run lint
npm run format
npm run format:check
```

## Development workflow

- `main`: stable, released code, published on GitHub Pages.
- `develop`: integration branch.
- `feature/*`: short-lived branches created from `develop` and merged back through pull requests.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).
