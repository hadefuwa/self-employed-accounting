# Monthly profit and loss

A prototype for self-employed people who want a simple monthly profit and loss. It reads PDF bank statements in the browser, sorts payments with rules, and works out profit and loss for each month, starting on any day you choose. Statements are never uploaded.

## Run it

    npm install
    npm run dev      # http://localhost:8788
    npm test
    npm run deploy   # Cloudflare Workers, static files only

`node test/read.js "statement.pdf"` prints what the reader finds in a statement.

## Limits

- Only PDFs that contain text; scanned or password-protected files are not supported.
- Tested with a small number of bank layouts, so check the figures against your statement.
- Data is kept only in the browser that loaded it.
- This is not tax or benefits advice.

Never commit real bank statements. `.gitignore` excludes PDF and CSV files.

## Licence

MIT, see [LICENSE](LICENSE). The bundled PDF reader in `public/vendor` is [PDF.js](https://github.com/mozilla/pdf.js), licensed under Apache 2.0 (`public/vendor/pdfjs-LICENSE.txt`).
