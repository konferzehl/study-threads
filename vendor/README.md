# Third-party libraries

Unmodified files from npm releases, kept here so the app works without a build step or a CDN.
They are covered by their own licenses, not by the one in the root of this repository.

| Files | Package | From (in the package) | License |
|---|---|---|---|
| `marked.js` | marked 15.0.12 | `marked.min.js` | [MIT](licenses/marked.txt) |
| `purify.js` | dompurify 3.5.2 | `dist/purify.min.js` | [Apache-2.0 or MPL-2.0](licenses/dompurify.txt) |
| `katex.js`, `katex.css` | katex 0.16.22 | `dist/*.min.*` | [MIT](licenses/katex.txt) |
| `fonts/` | katex 0.16.22 | `dist/fonts/*.woff2` | [SIL OFL 1.1](licenses/katex-fonts.txt), as stated inside the font files |
| `mermaid.js` | mermaid 11.17.2 | `dist/mermaid.min.js` | [MIT](licenses/mermaid.txt) |
| `pdf.mjs`, `pdf.worker.mjs` | pdfjs-dist 4.10.38 | `build/*.min.mjs` | [Apache-2.0](licenses/pdfjs-dist.txt) |

`mermaid.js` bundles further libraries.

To update one, replace the file with the one from the new release and change its version here.
