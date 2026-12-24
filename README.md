# Cavendish Notes

# I have NOT finished uploading all the files yet so it will not work.

Cavendish Notes is a local-first desktop math notebook built with Tauri, React, TypeScript, and Tailwind CSS.

## What it does

- **Local files, real disk:** open a folder, browse files in the left sidebar, open/save Markdown notes through native Tauri commands.
- **Mandatory autosave:** after a document has a file path, edits are autosaved automatically (debounced) with a visible save status.
- **WYSIWYG Markdown editor:** headings, lists, quotes, code blocks, bold/italic/underline, links, images, and text styling.
- **Math containers:** type `\math-container` to insert a KaTeX/LaTeX math block with inline editing, preview, and autocomplete suggestions.
- **Function plots:** insert a plot (`y = a*sin(b*x) + c` by default) and get automatic sliders for detected parameters.
- **Expanders:** collapsible sections for working notes.

## Layout (per spec)

- **Left sidebar:** file/folder navigation only.
- **Top bar:** settings/controls only (formatting, insert actions, save status).
- **Main pane:** pure white editor canvas with black text.

## Run

```bash
npm install
npm run tauri dev
```

## Verify

```bash
npx tsc --noEmit
npm test -- --run
npm run build
cd src-tauri && cargo test
```

## Notes

- Math rendering uses KaTeX (LaTeX-compatible) and is self-contained (no external LaTeX packages).
- The editor stores documents as Markdown with small HTML embeds for math/plot/expander nodes so they round-trip cleanly.
