# MyMuniDocs

> One document, every client municipality.

Static web app that generates the same Word document for every municipality served by a service
provider — legal consulting, accounting, public management and related fields — with the data
and the letterhead of each one. The data comes from a file exported from
[MyMuniBase](https://github.com/marcosraulino/mymunibase), and no file ever leaves the browser.

## Project status

Stable. See the [releases page](https://github.com/marcosraulino/mymunidocs/releases) for the
changelog. The app is available at <https://marcosraulino.github.io/mymunidocs/>.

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
3. **Base document.** Choose the `.docx` with the final text and the placeholders. Its header,
   footer and comments are not used; its footnotes and endnotes are.
4. **Review and generate.** Check the letterhead and the pending items of each municipality, choose
   the date and the municipalities, and generate the `.zip` with one `.docx` per municipality.

Without a letterhead, the document has no header and no footer.

## Placeholders

A placeholder is the path to a value in the exported data, between double braces. It always starts
at the municipality of the document, so the same base document works for all of them.

| Placeholder                                                                             | Value                     |
| --------------------------------------------------------------------------------------- | ------------------------- |
| `{{municipality.name}}`                                                                 | Name of the municipality  |
| `{{publicbody[kind=city_hall].cnpj}}`                                                   | CNPJ of the city hall     |
| `{{publicbody.appointment[end_date=][position.name=Prefeito(a)].public_official.name}}` | Name of the current mayor |
| `{{data}}`, `{{data_extenso}}`, `{{data_ano}}`                                          | Date chosen on the page   |

- Each part, separated by a dot, is a field, a link to another record or the name of a model that
  points to the current record. The help in step 3 lists the models and fields of the loaded file.
- `[field=value]` filters the records and `[field=]` keeps the ones without a value. Accents, case
  and punctuation are ignored.
- Written in uppercase, as in `{{MUNICIPALITY.NAME}}`, the value is also uppercase.
- CNPJ and CPF are shown with punctuation. The other values are shown as they were registered.

When the data does not have a model or field used by a placeholder, the generation is blocked,
because every document would be wrong. When only one municipality lacks the value, or has more than
one, the document is generated, the placeholder stays in the text and the reason is listed.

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

## Versioning

The project follows [Semantic Versioning](https://semver.org/). The current version is defined in
`package.json`. Each release is published on GitHub Releases with a tag in the plain
`MAJOR.MINOR.PATCH` format (for example, `1.0.0`) and changelog notes. Changes that break existing
base documents or the accepted data file require a new major version.
