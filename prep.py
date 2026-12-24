#!/usr/bin/env python3
"""
setup_opencode.py
-----------------
Prepares a project directory for OpenCode with:
1. SPEC.md at the project root
2. .opencode/opencode.json (OpenCode project configuration)
3. .opencode/skills/<skillname>/SKILL.md (fetches Taste & LaTeX skills from GitHub,
   plus a curated local Verification & QA skill tailored to Tauri/React/Math apps)
4. prompt.txt (ready-to-use starter prompt for OpenCode)

Usage:
    python setup_opencode.py [target_directory]
"""

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

# ---------------------------------------------------------------------------
# 1. SPEC.md Content
# ---------------------------------------------------------------------------
SPEC_MD = """# Application Specification (SPEC.md)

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
"""

# ---------------------------------------------------------------------------
# 2. .opencode/opencode.json Content
# ---------------------------------------------------------------------------
OPENCODE_CONFIG = {
    "$schema": "https://opencode.ai/config.json",
    "instructions": [
        "SPEC.md"
    ],
    "permission": {
        "edit": "allow",
        "bash": "allow"
    }
}

# ---------------------------------------------------------------------------
# 3. Skills (Remote URLs + Crucial Local Skill)
# ---------------------------------------------------------------------------
REMOTE_SKILLS = {
    "taste-skill": "https://raw.githubusercontent.com/Leonxlnx/taste-skill/main/skills/taste-skill/SKILL.md",
    "latex-document-skill": "https://raw.githubusercontent.com/ndpvt-web/latex-document-skill/main/SKILL.md",
}

# Crucial missing skill: Strict Tauri/React Verification & Testing workflow
# (directly enforces the user's "Tests, Validation, Verification" requirement)
TAURI_QA_SKILL = """---
name: tauri-react-verification
description: Enforce strict end-to-end testing, validation, build verification, and non-stub completion for Tauri + TypeScript + React + Tailwind projects. Use before marking any feature or task complete.
---

# Tauri + React Verification & QA Skill

Always follow this verification loop when implementing or modifying features in this project:

## 1. Zero-Stub Policy
- Never leave `TODO`, placeholder handlers, or "limitations" comments in place of working functionality.
- Every button, shortcut, slider, autosave hook, and file-system command must be wired end-to-end.

## 2. Unit & Integration Testing
- Write automated tests (e.g., Vitest + React Testing Library for frontend; `cargo test` for Rust/Tauri commands) covering:
  - File open/save and debounced autosave behavior.
  - Keyboard shortcuts (`Cmd/Ctrl+S`, `Cmd/Ctrl+O`, Undo/Redo).
  - `\math-container` trigger, autocomplete, and math rendering.
  - Function plot expression parsing and automatic slider generation.
  - Expander toggle state and Markdown serialization/deserialization.

## 3. Verification Checklist (Run Before Finishing)
1. **Type Check:** `npx tsc --noEmit` — zero TypeScript errors.
2. **Frontend Tests:** `npm test -- --run` — all tests passing.
3. **Frontend Build:** `npm run build` — clean production bundle.
4. **Rust Check & Tests:** `cargo test` inside `src-tauri/` — all tests passing and no broken Tauri commands.
5. **Visual / Style Check:** Confirm Swiss Style layout, light theme only, Banana palette chrome, and pure white (`#FFFFFF`) editor canvas with black (`#000000`) text.

## 4. Validate the Tests
- Ensure tests actually assert real behavior (not just `expect(true).toBe(true)` or mocked-out no-ops).
- If a test fails, fix the root cause in the implementation rather than weakening the test.
"""

# ---------------------------------------------------------------------------
# 4. prompt.txt Content
# ---------------------------------------------------------------------------
PROMPT_TXT = """Read SPEC.md carefully and follow it strictly.

Use the available skills in `.opencode/skills/`:
- `taste-skill` for crisp, intentional Swiss-style UI craft and typography.
- `latex-document-skill` as a reference for clean math formatting ergonomics (while strictly honoring the SPEC rule: NO Overleaf-style LaTeX editing and NO external LaTeX packages).
- `tauri-react-verification` to write tests, validate those tests, and verify both frontend and Rust/Tauri builds before finishing.

Build the complete Tauri + TypeScript + React + Tailwind CSS desktop application in this directory.
Remember:
1. Autosave is mandatory (non-optional).
2. Left sidebar = file/folder navigation only. Top bar = settings/controls only.
3. Editor canvas = pure white background with black text; surrounding UI = light Swiss Style using Banana Cream, Banana, Banana Stalk Brown, and Rotten Banana Black.
4. `\math-container` triggers WYSIWYG math with autocomplete and supportive tools.
5. Insert Plot button plots a function on an x-y plane with automatic parameter sliders.
6. Keep it simple, prefer native features, comment your code, and finish the entire project without leaving limitations or stubs.
"""


def fetch_url(url: str) -> str:
    """Fetch raw text content from a URL with a standard User-Agent."""
    req = urllib.request.Request(url, headers={"User-Agent": "opencode-setup-script/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8")


def main() -> None:
    target = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path.cwd()
    target.mkdir(parents=True, exist_ok=True)
    print(f"Setting up OpenCode directory at: {target}\n")

    # 1. Write SPEC.md
    spec_path = target / "SPEC.md"
    spec_path.write_text(SPEC_MD.strip() + "\n", encoding="utf-8")
    print(f"  [OK] Created {spec_path.relative_to(target)}")

    # 2. Write .opencode/opencode.json
    opencode_dir = target / ".opencode"
    opencode_dir.mkdir(parents=True, exist_ok=True)
    config_path = opencode_dir / "opencode.json"
    config_path.write_text(json.dumps(OPENCODE_CONFIG, indent=2) + "\n", encoding="utf-8")
    print(f"  [OK] Created {config_path.relative_to(target)}")

    # 3. Create .opencode/skills/<skillname>/SKILL.md
    skills_dir = opencode_dir / "skills"
    for skill_name, url in REMOTE_SKILLS.items():
        skill_folder = skills_dir / skill_name
        skill_folder.mkdir(parents=True, exist_ok=True)
        skill_file = skill_folder / "SKILL.md"
        try:
            content = fetch_url(url)
            skill_file.write_text(content, encoding="utf-8")
            print(f"  [OK] Downloaded {skill_file.relative_to(target)}")
        except (urllib.error.URLError, TimeoutError) as exc:
            placeholder = (
                f"---\nname: {skill_name}\ndescription: Could not auto-download during setup.\n---\n\n"
                f"Download manually from:\n{url}\n\nError encountered: {exc}\n"
            )
            skill_file.write_text(placeholder, encoding="utf-8")
            print(f"  [WARN] Could not fetch {skill_name} ({exc}). Wrote placeholder to {skill_file.relative_to(target)}")

    # Crucial added skill: tauri-react-verification
    qa_folder = skills_dir / "tauri-react-verification"
    qa_folder.mkdir(parents=True, exist_ok=True)
    qa_file = qa_folder / "SKILL.md"
    qa_file.write_text(TAURI_QA_SKILL.strip() + "\n", encoding="utf-8")
    print(f"  [OK] Created {qa_file.relative_to(target)}")

    # 4. Write prompt.txt
    prompt_path = target / "prompt.txt"
    prompt_path.write_text(PROMPT_TXT.strip() + "\n", encoding="utf-8")
    print(f"  [OK] Created {prompt_path.relative_to(target)}")

    print("\nDone! You can now run OpenCode in this directory and feed it prompt.txt.")


if __name__ == "__main__":
    main()