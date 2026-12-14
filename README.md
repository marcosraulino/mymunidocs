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
- [Node.js](https://nodejs.org/) (managed by [fnm](https://github.com/Schniz/fnm)), only for
  development
- [Biome](https://biomejs.dev/) for linting and formatting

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
