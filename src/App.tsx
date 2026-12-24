import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { MathInline } from "./editor/MathNode";
import { PlotBlock } from "./editor/PlotNode";
import { ExpanderBlock } from "./editor/ExpanderNode";
import { BlockIndent } from "./editor/Indent";
import { IndentRuler } from "./editor/IndentRuler";
import { htmlToMarkdown, markdownToHtml, newDocumentMarkdown } from "./lib/markdown";
import { parseDocument, serializeDocument } from "./lib/document";
import { applySuggestion, getEditorSuggestions, type EditorSuggestion } from "./lib/math";
import { colorTitleRange, plainTitle } from "./lib/titleColor";
import type { FileEntry, SaveState } from "./lib/types";

const isTauri = () => typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

const DEFAULT_DOC = newDocumentMarkdown();
const DEFAULT_TITLE = "Untitled";
const LAST_FOLDER_KEY = "banana-notes:last-folder";
const LAST_FILE_KEY = "banana-notes:last-file";

type AutocompleteState = {
  from: number;
  to: number;
  suggestions: EditorSuggestion[];
  activeIndex: number;
  left: number;
  top: number;
};

type FileDialog =
  | { kind: "new-file" }
  | { kind: "rename"; entry: FileEntry }
  | { kind: "delete"; entry: FileEntry };

function basename(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}
function dirname(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  if (parts.length <= 1) return path;
  return parts.slice(0, -1).join("/") || "/";
}
function titleFromPath(path: string | null): string {
  if (!path) return DEFAULT_TITLE;
  return basename(path).replace(/\.(md|markdown|txt|bnana)$/i, "") || DEFAULT_TITLE;
}
function ensureMdPath(path: string): string {
  if (/\.(md|markdown|txt|bnana)$/i.test(path)) return path;
  return path + ".md";
}
function isSafeFileName(name: string): boolean {
  return name.length > 0 && !/[/\\]/.test(name) && !name.includes("..");
}

function formatTime(ts: number | null): string {
  if (!ts) return "never";
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Detect a partial command such as `\ma` in the editor and build autocomplete options. */
function computeAutocomplete(ed: any): AutocompleteState | null {
  if (!ed || !ed.state.selection.empty) return null;
  const { state, view } = ed;
  const { from } = state.selection;
  const $from = state.doc.resolve(from);
  if ($from.parent.type.name === "codeBlock" || $from.parent.type.name === "code") return null;
  const textBefore = state.doc.textBetween(Math.max(0, from - 48), from, "\n", "\n");
  const match = textBefore.match(/\\[a-zA-Z-]*$/);
  if (!match) return null;
  const suggestions = getEditorSuggestions(match[0]);
  if (suggestions.length === 0) return null;
  const coords = view.coordsAtPos(from);
  return {
    from: from - match[0].length,
    to: from,
    suggestions,
    activeIndex: 0,
    left: coords.left,
    top: coords.bottom + 6,
  };
}

type TreeProps = {
  entries: FileEntry[];
  activePath: string | null;
  onOpenFile: (path: string) => void;
  onContextMenu: (e: React.MouseEvent, entry: FileEntry) => void;
  depth?: number;
};

function FileTree({ entries, activePath, onOpenFile, onContextMenu, depth = 0 }: TreeProps) {
  const [openDirs, setOpenDirs] = useState<Record<string, boolean>>({});
  // auto-open top level
  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const e of entries) if (e.isDir) next[e.path] = true;
    setOpenDirs((prev) => ({ ...next, ...prev }));
  }, [entries]);

  return (
    <div>
      {entries.map((entry) => {
        const isOpen = !!openDirs[entry.path];
        const paddingLeft = 8 + depth * 14;
        if (entry.isDir) {
          return (
            <div key={entry.path}>
              <button
                className="tree-row"
                style={{ paddingLeft }}
                onClick={() => setOpenDirs((p) => ({ ...p, [entry.path]: !p[entry.path] }))}
                onContextMenu={(e) => { e.preventDefault(); onContextMenu(e, entry); }}
                title={entry.path}
              >
                <span className="marker">{isOpen ? "▾" : "▸"}</span>
                <span className="name">{entry.name}</span>
              </button>
              {isOpen && entry.children && entry.children.length > 0 && (
                <FileTree entries={entry.children} activePath={activePath} onOpenFile={onOpenFile} onContextMenu={onContextMenu} depth={depth + 1} />
              )}
            </div>
          );
        }
        return (
          <div key={entry.path} className="tree-row-wrap">
            <button
              className={`tree-row ${activePath === entry.path ? "active" : ""}`}
              style={{ paddingLeft }}
              onClick={() => onOpenFile(entry.path)}
              onContextMenu={(e) => { e.preventDefault(); onContextMenu(e, entry); }}
              title={entry.path}
              data-testid={`file-${entry.name}`}
            >
              <span className="marker">•</span>
              <span className="name">{entry.name}</span>
              <span className="file-actions-trigger" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenu(e, entry); }} aria-label={`Actions for ${entry.name}`}>⋯</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const [workspaceDir, setWorkspaceDir] = useState<string | null>(null);
  const [tree, setTree] = useState<FileEntry[]>([]);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [docVersion, setDocVersion] = useState(0); // increments on load/new to force editor reset
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry: FileEntry } | null>(null);
  const [pageMargin, setPageMargin] = useState(56);
  const [autocomplete, setAutocomplete] = useState<AutocompleteState | null>(null);
  const [fileDialog, setFileDialog] = useState<FileDialog | null>(null);
  const [dialogName, setDialogName] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const pendingLoadRef = useRef<{ html: string; title: string; path: string } | null>(null);
  const titleElRef = useRef<HTMLDivElement | null>(null);
  const titleSelectionRef = useRef<Range | null>(null);
  const autocompleteRef = useRef<AutocompleteState | null>(null);
  autocompleteRef.current = autocomplete;

  // Hold latest values for autosave/shortcuts without stale closures.
  const filePathRef = useRef<string | null>(filePath);
  const titleRef = useRef<string>(title);
  const dirtyRef = useRef(false);
  const loadingRef = useRef(false); // prevents autosave during programmatic loads
  const saveTimer = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);

  useEffect(() => { filePathRef.current = filePath; }, [filePath]);
  useEffect(() => { titleRef.current = title; }, [title]);
  // Sync the editable title DOM when a file is loaded or reset.
  useEffect(() => {
    const el = titleElRef.current;
    if (el && el.innerHTML !== title) el.innerHTML = title;
  }, [title]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // Disable extensions we configure ourselves to avoid duplicates.
        underline: false,
        link: false,
      }),
      Placeholder.configure({ placeholder: "Write here. Type \\math-container to insert math." }),
      Underline,
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
      Image.configure({ inline: false, allowBase64: true }),
      TextStyle,
      Color,
      FontFamily,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      BlockIndent,
      MathInline,
      PlotBlock,
      ExpanderBlock,
    ],
    content: markdownToHtml(DEFAULT_DOC),
    editorProps: {
      attributes: {
        "data-testid": "editor",
        "aria-label": "Document editor",
      },
      handleKeyDown: (_view, event) => {
        const ac = autocompleteRef.current;
        if (!ac) return false;
        if (event.key === "Tab") {
          event.preventDefault();
          applyEditorSuggestion(ac, ac.activeIndex);
          return true;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setAutocomplete({ ...ac, activeIndex: (ac.activeIndex + step + ac.suggestions.length) % ac.suggestions.length });
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setAutocomplete(null);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      dirtyRef.current = true;
      setSaveState("dirty");
      scheduleAutosave();
      setAutocomplete(computeAutocomplete(ed));
    },
    onSelectionUpdate: ({ editor: ed }) => {
      titleSelectionRef.current = null;
      setAutocomplete(computeAutocomplete(ed));
    },
  }, [docVersion]);

  const applyEditorSuggestion = useCallback((ac: AutocompleteState, index: number) => {
    if (!editor) return;
    const suggestion = ac.suggestions[index];
    if (!suggestion) return;
    if (suggestion.mathContainer) {
      editor.chain().focus().deleteRange({ from: ac.from, to: ac.to })
        .insertContent({ type: "mathInline", attrs: { latex: "", startEditing: true } }).run();
    } else {
      const fragment = editor.state.doc.textBetween(ac.from, ac.to, "\n", "\n");
      const replacement = applySuggestion(fragment, suggestion.insert);
      editor.chain().focus().deleteRange({ from: ac.from, to: ac.to }).insertContent(replacement).run();
    }
    setAutocomplete(null);
  }, [editor]);

  const getMarkdown = useCallback((): string => {
    if (!editor) return "";
    return htmlToMarkdown(editor.getHTML());
  }, [editor]);

  const getSerialized = useCallback((): string => {
    // Persist title + title color in a tiny metadata header (portable, no extra files).
    const body = getMarkdown();
    return serializeDocument({ title: titleRef.current || DEFAULT_TITLE, titleColor: "#000000" }, body);
  }, [getMarkdown]);

  const refreshTree = useCallback(async (dir: string | null) => {
    if (!dir || !isTauri()) return;
    try {
      const entries = await invoke<FileEntry[]>("list_directory", { path: dir, depth: 4 });
      setTree(entries);
    } catch (e: any) {
      // Non-fatal: keep UI usable even if listing fails.
      console.warn("list_directory failed", e);
    }
  }, []);

  const persist = useCallback(async (opts?: { force?: boolean; pathOverride?: string | null }) => {
    if (!editor) return false;
    const force = !!opts?.force;
    const targetPath = opts?.pathOverride ?? filePathRef.current;
    if (!targetPath) {
      // No path yet: autosave can't silently write to disk without a location.
      // Manual save will prompt for a path.
      if (force) {
        const chosen = await pickSavePath();
        if (!chosen) return false;
        return persist({ force: true, pathOverride: chosen });
      }
      return false;
    }
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return false;
    }
    savingRef.current = true;
    setSaveState("saving");
    setLastError(null);
    try {
      const md = getSerialized();
      if (isTauri()) {
        await invoke("write_text_file", { path: targetPath, contents: md });
      } else {
        // Browser fallback (tests/dev): persist to localStorage so behavior is real.
        localStorage.setItem(`banana-doc:${targetPath}`, md);
      }
      localStorage.setItem(LAST_FILE_KEY, targetPath);
      dirtyRef.current = false;
      setSaveState("saved");
      setLastSavedAt(Date.now());
      filePathRef.current = targetPath;
      setFilePath(targetPath);
      // If the saved file is inside/near the workspace, refresh.
      const ws = workspaceDir || dirname(targetPath);
      if (!workspaceDir) setWorkspaceDir(ws);
      await refreshTree(ws);
      return true;
    } catch (e: any) {
      console.error(e);
      setSaveState("error");
      setLastError(e?.message || String(e));
      return false;
    } finally {
      savingRef.current = false;
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        // Run one more save to capture edits that happened during the previous save.
        void persist({ force: true, pathOverride: filePathRef.current });
      }
    }
  }, [editor, getMarkdown, refreshTree, workspaceDir]);

  const ensureAutosavePath = useCallback(async (): Promise<string> => {
    if (filePathRef.current) return filePathRef.current;
    if (isTauri()) {
      const p = await invoke<string>("create_default_document_path");
      const dir = await invoke<string>("default_notes_dir");
      filePathRef.current = p;
      setFilePath(p);
      const nextTitle = titleFromPath(p);
      setTitle(nextTitle);
      titleRef.current = nextTitle;
      setWorkspaceDir((prev) => prev || dir);
      return p;
    }
    // Browser fallback: still autosave to a stable local "file" name.
    const p = `autosave-${new Date().toISOString().slice(0, 10)}.md`;
    filePathRef.current = p;
    setFilePath(p);
    const nextTitle = titleFromPath(p);
    setTitle(nextTitle);
    titleRef.current = nextTitle;
    return p;
  }, []);

  const scheduleAutosave = useCallback(() => {
    // Mandatory autosave: debounce writes after edits. If no file exists yet,
    // we create a default local document path automatically so autosave is always on.
    if (loadingRef.current) return; // never autosave while loading content
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void (async () => {
        const path = await ensureAutosavePath();
        await persist({ force: false, pathOverride: path });
      })();
    }, 900);
  }, [ensureAutosavePath, persist]);

  useEffect(() => {
    return () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); };
  }, []);

  const loadFromPath = useCallback(async (path: string) => {
    try {
      setLastError(null);
      loadingRef.current = true;
      let content = "";
      if (isTauri()) {
        content = await invoke<string>("read_text_file", { path });
      } else {
        content = localStorage.getItem(`banana-doc:${path}`) || "";
      }
      const { meta, body } = parseDocument(content);
      const html = markdownToHtml(body);
      filePathRef.current = path;
      setFilePath(path);
      const nextTitle = meta.title || titleFromPath(path);
      setTitle(nextTitle);
      titleRef.current = nextTitle;
      dirtyRef.current = false;
      setSaveState("saved");
      setLastSavedAt(Date.now());
      localStorage.setItem(LAST_FILE_KEY, path);
      // Reset editor content directly (do NOT bump docVersion here; that remounts the editor
      // and would race with content setting, causing the "reopen overwrites" symptom).
      if (editor) {
        editor.commands.setContent(html, { emitUpdate: false });
      } else {
        // Editor not ready yet (startup). Apply when it mounts.
        pendingLoadRef.current = { html, title: nextTitle, path };
      }
      const dir = dirname(path);
      localStorage.setItem(LAST_FOLDER_KEY, dir);
      setWorkspaceDir((prev) => prev || dir);
      await refreshTree(workspaceDir || dir);
    } catch (e: any) {
      setLastError(e?.message || String(e));
      setSaveState("error");
    } finally {
      // allow autosave after the load settles
      setTimeout(() => { loadingRef.current = false; }, 0);
    }
  }, [editor, refreshTree, workspaceDir]);

  const pickOpenPath = async (): Promise<string | null> => {
    if (!isTauri()) {
      // Browser fallback for dev/tests
      const p = window.prompt("Enter a document path/name to open (browser fallback):", filePathRef.current || "untitled.md");
      return p ? ensureMdPath(p) : null;
    }
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt", "bnana"] }],
    });
    if (!selected || Array.isArray(selected)) return null;
    return selected;
  };

  const pickSavePath = async (): Promise<string | null> => {
    if (!isTauri()) {
      const p = window.prompt("Save as (browser fallback path/name):", filePathRef.current || "untitled.md");
      return p ? ensureMdPath(p) : null;
    }
    const selected = await save({
      defaultPath: filePathRef.current || `${titleRef.current || "untitled"}.md`,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
    });
    if (!selected) return null;
    return ensureMdPath(selected);
  };

  const handleOpen = useCallback(async () => {
    // If dirty, do a quick save before switching (mandatory autosave spirit).
    if (dirtyRef.current && filePathRef.current) await persist({ force: true });
    const path = await pickOpenPath();
    if (!path) return;
    await loadFromPath(path);
  }, [loadFromPath, persist]);

  const handleSave = useCallback(async () => {
    await persist({ force: true });
  }, [persist]);

  const handleSaveAs = useCallback(async () => {
    const path = await pickSavePath();
    if (!path) return;
    filePathRef.current = path;
    setFilePath(path);
    setTitle(titleFromPath(path));
    await persist({ force: true, pathOverride: path });
  }, [persist]);

  const handleNew = useCallback(async () => {
    if (dirtyRef.current && filePathRef.current) await persist({ force: true });
    filePathRef.current = null;
    setFilePath(null);
    setTitle(DEFAULT_TITLE);
    setSaveState("idle");
    setLastSavedAt(null);
    setLastError(null);
    dirtyRef.current = false;
    setDocVersion((v) => v + 1);
    setTimeout(() => {
      editor?.commands.setContent(markdownToHtml(DEFAULT_DOC), { emitUpdate: false });
    }, 0);
  }, [editor, persist]);

  const handleOpenFolder = useCallback(async () => {
    if (!isTauri()) {
      const p = window.prompt("Folder path (browser fallback):", workspaceDir || "");
      if (p) { setWorkspaceDir(p); localStorage.setItem(LAST_FOLDER_KEY, p); await refreshTree(p); }
      return;
    }
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return;
    setWorkspaceDir(selected);
    localStorage.setItem(LAST_FOLDER_KEY, selected);
    await refreshTree(selected);
  }, [refreshTree, workspaceDir]);

  // Sidebar file actions use an in-app dialog with explicit Confirm/Cancel so
  // they work reliably inside the Tauri webview (native prompt/confirm are often blocked).
  const closeFileDialog = useCallback(() => {
    setFileDialog(null);
    setDialogError(null);
  }, []);

  const openNewFileDialog = useCallback(() => {
    setDialogName("untitled.md");
    setDialogError(null);
    setFileDialog({ kind: "new-file" });
  }, []);

  const openRenameDialog = useCallback((entry: FileEntry) => {
    setDialogName(entry.name);
    setDialogError(null);
    setFileDialog({ kind: "rename", entry });
  }, []);

  const openDeleteDialog = useCallback((entry: FileEntry) => {
    setDialogError(null);
    setFileDialog({ kind: "delete", entry });
  }, []);

  const confirmFileDialog = useCallback(async () => {
    if (!fileDialog) return;
    if (fileDialog.kind === "new-file") {
      const name = ensureMdPath(dialogName.trim());
      if (!isSafeFileName(name)) { setDialogError("Enter a file name without path separators."); return; }
      try {
        const base = workspaceDir || (isTauri() ? await invoke<string>("default_notes_dir") : "");
        if (!base) { setDialogError("Open a folder first to create a file in the sidebar."); return; }
        const path = `${base.replace(/\/$/, "")}/${name}`;
        const starter = serializeDocument(
          { title: name.replace(/\.(md|markdown|txt|bnana)$/i, ""), titleColor: "#000000" },
          newDocumentMarkdown(),
        );
        if (isTauri()) await invoke("create_file", { path, contents: starter });
        else localStorage.setItem(`banana-doc:${path}`, starter);
        if (!workspaceDir) {
          setWorkspaceDir(base);
          localStorage.setItem(LAST_FOLDER_KEY, base);
        }
        await refreshTree(base);
        await loadFromPath(path);
        closeFileDialog();
      } catch (e: any) {
        setDialogError(e?.message || String(e));
      }
      return;
    }

    const entry = fileDialog.entry;
    if (fileDialog.kind === "rename") {
      const raw = dialogName.trim();
      if (!isSafeFileName(raw)) { setDialogError("Enter a name without path separators."); return; }
      const ext = entry.name.match(/\.[^.]+$/)?.[0] || "";
      const name = entry.isDir || /\.[a-zA-Z0-9]+$/.test(raw) ? raw : raw + ext;
      if (name === entry.name) { closeFileDialog(); return; }
      const parent = dirname(entry.path);
      const nextPath = `${parent}/${name}`.replace(/\/+/g, "/");
      try {
        if (isTauri()) await invoke("rename_path", { oldPath: entry.path, newPath: nextPath });
        else {
          const existing = localStorage.getItem(`banana-doc:${entry.path}`);
          if (existing !== null) localStorage.setItem(`banana-doc:${nextPath}`, existing);
          localStorage.removeItem(`banana-doc:${entry.path}`);
        }
        if (filePathRef.current === entry.path) {
          filePathRef.current = nextPath;
          setFilePath(nextPath);
          localStorage.setItem(LAST_FILE_KEY, nextPath);
          if (plainTitle(titleRef.current) === titleFromPath(entry.path)) {
            const nextTitle = titleFromPath(nextPath);
            setTitle(nextTitle);
            titleRef.current = nextTitle;
          }
        }
        if (workspaceDir) await refreshTree(workspaceDir);
        closeFileDialog();
      } catch (e: any) {
        setDialogError(e?.message || String(e));
      }
      return;
    }

    // Delete only runs after explicit confirmation.
    try {
      if (isTauri()) await invoke("delete_path", { path: entry.path });
      else localStorage.removeItem(`banana-doc:${entry.path}`);
      if (filePathRef.current === entry.path) {
        filePathRef.current = null;
        setFilePath(null);
        setTitle(DEFAULT_TITLE);
        titleRef.current = DEFAULT_TITLE;
        if (editor) editor.commands.setContent(markdownToHtml(DEFAULT_DOC), { emitUpdate: false });
        dirtyRef.current = false;
        setSaveState("idle");
      }
      if (workspaceDir) await refreshTree(workspaceDir);
      closeFileDialog();
    } catch (e: any) {
      setDialogError(e?.message || String(e));
    }
  }, [fileDialog, dialogName, workspaceDir, refreshTree, loadFromPath, closeFileDialog, editor]);

  const handleCopyPath = useCallback(async (entry: FileEntry) => {
    try {
      await navigator.clipboard.writeText(entry.path);
      window.alert("Path copied to clipboard:\n" + entry.path);
    } catch {
      window.alert(entry.path);
    }
  }, []);

  // Global keyboard shortcuts (Cmd/Ctrl+S, Cmd/Ctrl+O, etc.)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        if (e.shiftKey) void handleSaveAs();
        else void handleSave();
      } else if (key === "o") {
        e.preventDefault();
        if (e.shiftKey) void handleOpenFolder();
        else void handleOpen();
      } else if (key === "n") {
        e.preventDefault();
        void handleNew();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNew, handleOpen, handleOpenFolder, handleSave, handleSaveAs]);

  // When workspace changes, refresh tree.
  useEffect(() => { if (workspaceDir) void refreshTree(workspaceDir); }, [workspaceDir, refreshTree]);

  // Apply any pending load once the editor is ready (handles startup race).
  useEffect(() => {
    if (!editor) return;
    const pending = pendingLoadRef.current;
    if (pending) {
      loadingRef.current = true;
      editor.commands.setContent(pending.html, { emitUpdate: false });
      filePathRef.current = pending.path;
      setFilePath(pending.path);
      setTitle(pending.title);
      titleRef.current = pending.title;
      dirtyRef.current = false;
      setSaveState("saved");
      pendingLoadRef.current = null;
      setTimeout(() => { loadingRef.current = false; }, 0);
    }
  }, [editor]);

  // Restore last folder (and last opened file) on startup.
  useEffect(() => {
    const lastFolder = localStorage.getItem(LAST_FOLDER_KEY);
    const lastFile = localStorage.getItem(LAST_FILE_KEY);
    (async () => {
      if (lastFolder) {
        setWorkspaceDir(lastFolder);
        await refreshTree(lastFolder);
      }
      if (lastFile) {
        try {
          if (isTauri()) {
            // confirm file exists by reading; if it fails, ignore
            await invoke<string>("read_text_file", { path: lastFile });
          }
          await loadFromPath(lastFile);
        } catch {
          // stale path; ignore
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toolbar actions
  const setHeading = (level: 0 | 1 | 2 | 3) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    if (level === 0) chain.setParagraph().run();
    else chain.toggleHeading({ level }).run();
  };

  const insertImage = async () => {
    if (!editor) return;
    if (isTauri()) {
      const selected = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      // Read via Rust and embed as a data URL so the image renders reliably in the webview.
      try {
        const src = await invoke<string>("read_file_base64", { path: selected });
        editor.chain().focus().setImage({ src, alt: basename(selected) }).run();
      } catch {
        const { convertFileSrc } = await import("@tauri-apps/api/core");
        const src = convertFileSrc(selected);
        editor.chain().focus().setImage({ src, alt: basename(selected) }).run();
      }
    } else {
      const url = window.prompt("Image URL (or data URL):");
      if (url) editor.chain().focus().setImage({ src: url }).run();
    }
  };

  const insertPlot = () => {
    editor?.chain().focus().insertContent({ type: "plotBlock", attrs: { expr: "a*sin(b*x) + c", params: { a: 1, b: 1, c: 0 } } }).run();
  };

  const insertMath = () => {
    editor?.chain().focus().insertContent({ type: "mathInline", attrs: { latex: "x^2 + y^2 = z^2", startEditing: true } }).run();
  };

  const insertExpander = () => {
    editor?.chain().focus().insertContent({ type: "expanderBlock", attrs: { title: "Details", open: true }, content: [{ type: "paragraph" }] }).run();
  };

  const onTitleChange = (html: string) => {
    setTitle(html);
    titleRef.current = html;
    dirtyRef.current = true;
    setSaveState("dirty");
    scheduleAutosave();
  };

  const saveTitleSelection = () => {
    const el = titleElRef.current;
    const sel = window.getSelection();
    if (el && sel && sel.rangeCount > 0 && !sel.isCollapsed && el.contains(sel.anchorNode) && el.contains(sel.focusNode)) {
      titleSelectionRef.current = sel.getRangeAt(0).cloneRange();
    } else {
      titleSelectionRef.current = null;
    }
  };

  /** Apply the standard text color control to highlighted title text, else editor text. */
  const applyTextColor = (color: string) => {
    const el = titleElRef.current;
    const sel = window.getSelection();
    const liveRange = sel && sel.rangeCount > 0 && !sel.isCollapsed && el && el.contains(sel.anchorNode)
      ? sel.getRangeAt(0)
      : null;
    const range = liveRange || titleSelectionRef.current;
    if (el && range && !range.collapsed && el.contains(range.commonAncestorContainer)) {
      onTitleChange(colorTitleRange(el, range, color));
      titleSelectionRef.current = null;
      return;
    }
    editor?.chain().focus().setColor(color).run();
  };

  const saveLabel = useMemo(() => {
    switch (saveState) {
      case "saving": return "Saving…";
      case "saved": return "Saved";
      case "dirty": return "Unsaved changes";
      case "error": return "Save error";
      default: return filePath ? "Ready" : "New document";
    }
  }, [saveState, filePath]);

  const saveHint = useMemo(() => {
    if (!filePath) return "Autosave activates after you save to a file once.";
    if (saveState === "error" && lastError) return lastError;
    if (saveState === "dirty") return "Autosave will write this file shortly.";
    return `Last saved ${formatTime(lastSavedAt)}`;
  }, [filePath, saveState, lastError, lastSavedAt]);

  const activeMarks = {
    bold: editor?.isActive("bold"),
    italic: editor?.isActive("italic"),
    underline: editor?.isActive("underline"),
    strike: editor?.isActive("strike"),
    code: editor?.isActive("code"),
    bullet: editor?.isActive("bulletList"),
    ordered: editor?.isActive("orderedList"),
    quote: editor?.isActive("blockquote"),
    codeBlock: editor?.isActive("codeBlock"),
    h1: editor?.isActive("heading", { level: 1 }),
    h2: editor?.isActive("heading", { level: 2 }),
    h3: editor?.isActive("heading", { level: 3 }),
  };

  const dialogTitle = fileDialog?.kind === "new-file"
    ? "New file"
    : fileDialog?.kind === "rename"
      ? `Rename ${fileDialog.entry.isDir ? "folder" : "file"}`
      : "Confirm delete";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <div className="eyebrow">Local-first math notebook</div>
          <h1 className="title">Cavendish Notes</h1>
        </div>

        <div className="toolbar" aria-label="Editor controls">
          <div className="toolbar-group">
            <button className="tool-btn" onClick={handleNew} title="New (Cmd/Ctrl+N)">New</button>
            <button className="tool-btn" onClick={handleOpen} title="Open (Cmd/Ctrl+O)">Open</button>
            <button className="tool-btn primary" onClick={handleSave} title="Save (Cmd/Ctrl+S)">Save</button>
          </div>

          <div className="toolbar-group">
            <select
              className="tool-select"
              aria-label="Block style"
              value={activeMarks.h1 ? "h1" : activeMarks.h2 ? "h2" : activeMarks.h3 ? "h3" : "p"}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "p") setHeading(0);
                if (v === "h1") setHeading(1);
                if (v === "h2") setHeading(2);
                if (v === "h3") setHeading(3);
              }}
            >
              <option value="p">Paragraph</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
            </select>
            <select
              className="tool-select"
              aria-label="Font"
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) editor?.chain().focus().unsetFontFamily().run();
                else editor?.chain().focus().setFontFamily(v).run();
              }}
            >
              <option value="">Default font</option>
              <option value='"Helvetica Neue", Arial, sans-serif'>Helvetica</option>
              <option value='Georgia, "Times New Roman", serif'>Georgia</option>
              <option value='"SF Mono", Menlo, Consolas, monospace'>Mono</option>
            </select>
            <input
              className="tool-color"
              type="color"
              aria-label="Text color"
              defaultValue="#000000"
              onChange={(e) => applyTextColor(e.target.value)}
              title="Text color (select title text to color the title)"
            />
            <label className="margin-control" title="Page margin">
              Margins
              <input type="range" min={24} max={96} value={pageMargin} onChange={(e) => setPageMargin(Number(e.target.value))} aria-label="Page margins" />
              <span className="margin-value">{pageMargin}px</span>
            </label>
          </div>

          <div className="toolbar-group">
            <button className={`tool-btn ${activeMarks.bold ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleBold().run()} title="Bold"><strong>B</strong></button>
            <button className={`tool-btn ${activeMarks.italic ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleItalic().run()} title="Italic"><em>I</em></button>
            <button className={`tool-btn ${activeMarks.underline ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleUnderline().run()} title="Underline"><span style={{ textDecoration: "underline" }}>U</span></button>
            <button className={`tool-btn ${activeMarks.bullet ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleBulletList().run()} title="Bulleted list">• List</button>
            <button className={`tool-btn ${activeMarks.ordered ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleOrderedList().run()} title="Numbered list">1. List</button>
            <button className={`tool-btn ${activeMarks.quote ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleBlockquote().run()} title="Quote">“ ”</button>
            <button className={`tool-btn ${activeMarks.codeBlock ? "active" : ""}`} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} title="Code block">{"</>"}</button>
          </div>

          <div className="toolbar-group">
            <button className="tool-btn" onClick={insertMath} title="Insert math container">∑ Math</button>
            <button className="tool-btn" onClick={insertPlot} title="Insert function plot with automatic sliders">Insert Plot</button>
            <button className="tool-btn" onClick={insertExpander} title="Insert expander">Expander</button>
            <button className="tool-btn" onClick={insertImage} title="Insert image">Image</button>
          </div>

          <div className="toolbar-group">
            <button className="tool-btn" onClick={() => editor?.chain().focus().undo().run()} title="Undo (Cmd/Ctrl+Z)">Undo</button>
            <button className="tool-btn" onClick={() => editor?.chain().focus().redo().run()} title="Redo (Cmd/Ctrl+Shift+Z)">Redo</button>
          </div>

          <div className="save-status" aria-live="polite" data-testid="save-status">
            <strong>{saveLabel}</strong>
            <span>{saveHint}</span>
          </div>
        </div>
      </header>

      <aside className="sidebar">
        <div className="sidebar-header">
          <div>
            <div className="panel-label">Workspace</div>
            <h2>Files</h2>
            <div className="workspace-path" data-testid="workspace-path">
              {workspaceDir ? basename(workspaceDir) : "No folder opened"}
            </div>
          </div>
          <div className="sidebar-actions">
            <button className="tool-btn" onClick={openNewFileDialog} title="New file in folder" data-testid="new-file-btn">New file</button>
            <button className="tool-btn" onClick={handleOpenFolder} title="Open folder (Cmd/Ctrl+Shift+O)">Open folder</button>
          </div>
        </div>

        <div className="file-tree" data-testid="file-tree" onClick={() => setContextMenu(null)}>
          {tree.length > 0 ? (
            <FileTree
              entries={tree}
              activePath={filePath}
              onOpenFile={(p) => { setContextMenu(null); void loadFromPath(p); }}
              onContextMenu={(e, entry) => setContextMenu({ x: e.clientX, y: e.clientY, entry })}
            />
          ) : (
            <div className="empty-tree">
              <p style={{ marginTop: 0 }}><strong>No folder selected.</strong></p>
              <p>Open a folder to browse local files. Click any file to open it in the editor.</p>
              <p style={{ marginBottom: 0 }}>Tip: use <span style={{ fontFamily: 'SF Mono, Menlo, monospace' }}>Cmd/Ctrl+O</span> to open a file directly.</p>
            </div>
          )}
        </div>

        {contextMenu && (
          <div className="context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onMouseLeave={() => setContextMenu(null)}>
            {!contextMenu.entry.isDir && (
              <button onClick={() => { const e = contextMenu.entry; setContextMenu(null); void loadFromPath(e.path); }}>Open</button>
            )}
            <button onClick={() => { const e = contextMenu.entry; setContextMenu(null); openRenameDialog(e); }}>Rename</button>
            <button onClick={() => { const e = contextMenu.entry; setContextMenu(null); void handleCopyPath(e); }}>Copy path</button>
            <button className="danger" onClick={() => { const e = contextMenu.entry; setContextMenu(null); openDeleteDialog(e); }}>Delete</button>
          </div>
        )}
      </aside>

      <main className="main-pane">
        <div className="document-column">
          <IndentRuler editor={editor} pageMargin={pageMargin} />
          <div className="document-frame" style={{ padding: `44px ${pageMargin}px 64px` }}>
            <div className="doc-meta">
              <span>{filePath ? basename(filePath) : "Unsaved document"}</span>
              <span>{saveState === "dirty" ? "Edited" : saveState === "saving" ? "Writing to disk…" : "Local file"}</span>
            </div>
            <div className="title-row">
              <h2
                ref={titleElRef}
                className="doc-title"
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                aria-label="Document title"
                aria-multiline="false"
                data-testid="doc-title"
                onInput={() => { if (titleElRef.current) onTitleChange(titleElRef.current.innerHTML); }}
                onMouseUp={saveTitleSelection}
                onKeyUp={saveTitleSelection}
                onSelect={saveTitleSelection}
              />
            </div>

            <EditorContent editor={editor} />
            {autocomplete && editor && (
              <div className="math-trigger-popup" style={{ left: autocomplete.left, top: autocomplete.top }} data-testid="math-autocomplete">
                {autocomplete.suggestions.map((s, i) => (
                  <button
                    key={s.label}
                    type="button"
                    className={i === autocomplete.activeIndex ? "active" : ""}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyEditorSuggestion(autocomplete, i);
                    }}
                  >
                    <span className="cmd">{s.label}</span>
                    <span className="hint">{s.detail}</span>
                  </button>
                ))}
                <div className="autocomplete-hint">Tab to insert · ↑↓ to choose</div>
              </div>
            )}
          </div>
        </div>
      </main>

      {fileDialog && (
        <div
          className="dialog-backdrop"
          data-testid="file-dialog"
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeFileDialog(); }}
        >
          <div className="dialog-card" role="dialog" aria-modal="true" aria-label={dialogTitle}>
            <div className="panel-label">File management</div>
            <h3>{dialogTitle}</h3>
            {fileDialog.kind === "delete" ? (
              <p>Delete <strong>{fileDialog.entry.name}</strong>? This cannot be undone.</p>
            ) : (
              <input
                data-testid="dialog-input"
                value={dialogName}
                onChange={(e) => setDialogName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); void confirmFileDialog(); }
                  if (e.key === "Escape") closeFileDialog();
                }}
                autoFocus
              />
            )}
            {dialogError && <div className="dialog-error" role="alert">{dialogError}</div>}
            <div className="dialog-actions">
              <button type="button" className="tool-btn" data-testid="dialog-cancel" onClick={closeFileDialog}>Cancel</button>
              <button
                type="button"
                className={`tool-btn ${fileDialog.kind === "delete" ? "danger" : "primary"}`}
                data-testid="dialog-confirm"
                onClick={() => void confirmFileDialog()}
              >
                {fileDialog.kind === "new-file" ? "Create" : fileDialog.kind === "rename" ? "Rename" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
