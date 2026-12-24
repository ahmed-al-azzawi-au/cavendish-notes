# Application Specification (SPEC.md)

## 1. Tech Stack & Environment
- **Desktop Framework:** Tauri (Rust backend via `cargo`)
- **Frontend:** TypeScript, React, Tailwind CSS (Node.js)
- **Principle:** Prefer native OS and Tauri features over heavy third-party abstractions. Keep it simple—do not overcomplicate.

## 2. Quality Assurance & Engineering Standards
- Follow this `SPEC.md` strictly.
- **Tests:** Write unit and integration tests for core logic (file I/O, autosave, math parsing, function plotting, state management).
- **Validation & Verification:** Run all tests, validate outputs, verify the Tauri + frontend build succeeds cleanly, and fix all errors before finishing.
- **Comments:** Write clear, concise comments explaining non-obvious logic.
- **Completion:** Finish the entire project end-to-end. Do not stop at stubs or list "limitations" in place of working features.

## 3. Prescribed Style & Theme
- **Design System:** Swiss Style (clean grid alignment, crisp typography, generous whitespace, high-contrast hierarchy).
- **Theme:** Light theme only.
- **Color Palette** (minor tuning allowed; do not overhaul):
  - **Banana Cream** (chrome / secondary backgrounds): `#FFF8DC`
  - **Banana** (accents / active states / highlights): `#FFE135`
  - **Banana Stalk Brown** (borders / muted icons / secondary text): `#6B4F1D`
  - **Rotten Banana Black** (primary UI text / strong rules): `#1E1A14`
- **Editor Canvas:** Pure white background (`#FFFFFF`) with black text (`#000000`) so documents are immediately ready for clean export and screenshots.

## 4. Layout Architecture
- **Left Sidebar:** Navigation only (local file/folder tree).
- **Top Bar:** Settings and formatting/insert controls only (fonts, colors, Insert Plot, save status, etc.).
- **Main Pane:** Clean white WYSIWYG document editor.

## 5. Required Functionalities
- **Local File Management:**
  - Native local file/folder opening and saving via Tauri.
  - Left sidebar file/folder explorer; single-click to open files.
- **Autosave & Save:**
  - Manual save functionality + **mandatory autosave** (non-optional, debounced, with clear status indicator).
- **Keyboard Shortcuts:**
  - Standard desktop shortcuts: `Cmd/Ctrl+S` (Save), `Cmd/Ctrl+O` (Open), `Cmd/Ctrl+Z` (Undo), `Cmd/Ctrl+Shift+Z` / `Ctrl+Y` (Redo), etc.
- **WYSIWYG Markdown & Rich Text:**
  - Full WYSIWYG Markdown support (headings, bold, italic, bullets, numbered lists, code blocks, etc.).
  - Additional styling controls: text colors, fonts, and standard rich-text formatting options.
  - **Expanders:** Collapsible/expandable content blocks.
- **WYSIWYG Math:**
  - Triggered by typing `\math-container`.
  - Powered by MathJax or KaTeX/LaTeX-compatible rendering.
  - Includes autocomplete and supportive editing tools for writing math smoothly.
- **Images & Function Plotting:**
  - Inline image insertion.
  - **Insert Plot** button: embeds an interactive x-y plot of a mathematical function with **automatic parameter sliders** (e.g., `a*sin(b*x) + c` automatically generates sliders for `a`, `b`, `c`).

## 6. Explicit Non-Goals (Out of Scope)
- **No Overleaf-style LaTeX editing:** This app is for people *writing maths*, not LaTeX enthusiasts managing `.tex` source files.
- **No external LaTeX packages:** Keep math rendering self-contained.

## 7. General Rules for AI Agents
- Only ask questions if absolutely critical; otherwise make sensible, simple defaults and proceed.
- Prefer native Tauri/browser capabilities over non-native workarounds.
- Complete the entire project, verify tests and builds, and comment code clearly.
