# File-type switches for project uploads

Status: proposed 2026-12-22, waiting for the owner's approval. Nothing is built.

## Why

Uploading a folder brings every supported file with it. Someone who wants the notes and PDFs from a code folder gets
its Python files too, and can only skip them one row at a time. A large folder is worse: a plan takes at most
`BULK_UPLOAD_MAX_FILES` files (default 200), so 40 Markdown, 12 PDF and 230 Python files are refused before any list
appears.

## What the person sees

On a project's **Documents** tab, after **Upload files**, **Upload folder** or a drop:

```
Upload to "Thesis"
Which file types should go up?
  [on ]  Markdown  .md     40
  [on ]  PDF       .pdf    12
  [off]  Python    .py    230
All on · All off
3 files aren't supported: left out
                      Cancel   Continue with 52 files
```

Then today's list appears for those 52 files, with one line above it: "230 files left out by type: Python · Change".
**Change** goes back to the switches with the same pick.

## Rules

- One switch for each file type found in the pick, with its count. Spellings of one type share a switch: `.md` and
  `.markdown`, `.jpg` and `.jpeg`, `.yaml` and `.yml`. Files with no extension that are accepted today (`Makefile`,
  `pre-commit`, a PDF named without one) share one switch, "No extension". Their first 5 bytes are read
  before the switches appear, as today: that is how a PDF without an extension is told from an unsupported file.
- The step is skipped when the pick has only one type. There is nothing to choose.
- Files of a type that is off are not hashed, named to the server or sent, and nothing else of them is read.
- Off types are remembered in this browser, for every project. Their switches start off next time, still shown with
  their counts. If that would leave nothing to upload, every switch starts on.
- When the server refuses the plan (too many files, for one), the person returns to the switches with the message,
  and the pick is kept. Today the pick is lost.
- The note "existing paths absent from this selection" compares with everything picked, so a type that is off isn't
  reported as missing from the folder.
- Phone width and keyboard: each switch is a labelled checkbox-style control, at least 40 px tall on a phone.

## Not included

- A project-wide rule set by an owner ("no Python files here, for anyone").
- New file types. The switches choose among the types a project accepts today.
- The single-file open button in the header, which takes PDF, text and Markdown only.

## Approaches

1. **A step before the list (chosen).** Works for folders over the limit, and nothing about unwanted files leaves the
   browser. Costs one more click when a pick has mixed types.
2. **Switches inside today's list.** No extra click, but the list never appears for a folder over the limit, and every
   file is hashed and named to the server first.
3. **A filter set before picking.** The person chooses without seeing what the folder holds.

The owner chose switches per upload over a project-wide rule on 2026-12-22. Putting them before the list is the
builder's call, because of the limit.

## For the builder

Browser only: `src/lib/uploadBatch.js` (types and labels), `src/lib/bulkUploadStore.js` (a `types` phase between
`collect` and hashing), `src/components/projects/BulkUploadPanel.jsx`. No server change or migration. Update the user
guide, the library guide and the changelog, and walk it in a browser with a mixed folder of more than 200 files.
