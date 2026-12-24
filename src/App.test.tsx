import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { open, save } from "@tauri-apps/plugin-dialog";
import App from "./App";

const invokeMock = vi.fn();
import appCss from "./index.css?raw";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: any[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://${p}`,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));

function mockTauriFiles() {
  (window as any).__TAURI_INTERNALS__ = {};
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "list_directory") return [];
    if (cmd === "read_text_file") return "# Note\n";
    if (cmd === "default_notes_dir") return "/notes";
    if (cmd === "create_default_document_path") return "/notes/Untitled.md";
    return null;
  });
}

describe("Cavendish Notes app", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
    delete (window as any).__TAURI_INTERNALS__;
    vi.mocked(open).mockResolvedValue(null);
    vi.mocked(save).mockResolvedValue(null);
  });

  it("renders the main layout and inserts a Plotly plot with sliders", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText("Cavendish Notes")).toBeInTheDocument();
    expect(screen.getByText("Files")).toBeInTheDocument();
    expect(screen.getByLabelText("Document editor")).toBeInTheDocument();
    expect(screen.getByTestId("indent-ruler")).toBeInTheDocument();
    // Ruler is outside the white document canvas.
    expect(screen.getByTestId("indent-ruler").closest(".document-frame")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Insert Plot" }));
    expect(await screen.findByTestId("plot-node")).toBeInTheDocument();
    expect(screen.getByTestId("plot-expression")).toHaveTextContent("a*sin(b*x) + c");
    expect(screen.getByTestId("plot-canvas")).toBeInTheDocument();

    expect(screen.getByTestId("plot-param-a")).toBeInTheDocument();
    expect(screen.getByTestId("plot-param-b")).toBeInTheDocument();
    expect(screen.getByTestId("plot-param-c")).toBeInTheDocument();

    // Caret and selection styling for the Edit Function input.
    expect(appCss).toContain("caret-color: #000");
    expect(appCss).toContain(".plot-editor input::selection");
  });

  it("inserts math and converts quoted text to \\text{}", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getAllByTitle("Insert math container")[0]);
    expect(document.querySelector(".math-node")).toBeTruthy();

    const input = await screen.findByTestId("math-input");
    await user.clear(input);
    await user.type(input, '"speed"');
    expect(input).toHaveValue("\\text{speed}");
    expect(screen.getByTestId("math-preview").innerHTML).toContain("katex");
  });

  it("opens autocomplete on \\ma and applies the highlighted suggestion with Tab", async () => {
    const user = userEvent.setup();
    render(<App />);

    const editorEl = screen.getByLabelText("Document editor");
    await user.click(editorEl);
    await user.type(editorEl, "\\ma");
    const popup = await screen.findByTestId("math-autocomplete");
    expect(popup).toHaveTextContent("\\math-container");
    expect(popup.querySelector(".active")).toHaveTextContent("\\math-container");

    await user.keyboard("{Tab}");
    expect(document.querySelector(".math-node")).toBeTruthy();
    expect(await screen.findByTestId("math-input")).toBeInTheDocument();
  });

  it("opens autocomplete on other partial commands and inserts on Tab", async () => {
    const user = userEvent.setup();
    render(<App />);

    const editorEl = screen.getByLabelText("Document editor");
    await user.click(editorEl);
    await user.type(editorEl, "\\fr");
    expect(await screen.findByTestId("math-autocomplete")).toHaveTextContent("\\frac");
    await user.keyboard("{Tab}");
    expect(editorEl).toHaveTextContent("\\frac{a}{b}");
  });

  it("dragging the external ruler changes block indentation", () => {
    render(<App />);
    const editorEl = screen.getByLabelText("Document editor");
    const handle = screen.getByTestId("ruler-left-handle");

    fireEvent.pointerDown(handle, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 130 });
    fireEvent.pointerUp(window);

    expect(editorEl.innerHTML).toMatch(/data-indent="[1-9]\d*"/);
  });

  it("nests ordered list items with Tab and uses hierarchical decimal counters", async () => {
    const user = userEvent.setup();
    render(<App />);

    const editorEl = screen.getByLabelText("Document editor");
    await user.click(editorEl);
    await user.click(screen.getByTitle("Numbered list"));
    await user.type(editorEl, "Hello{Enter}World");
    await user.keyboard("{Tab}");

    expect(editorEl.querySelectorAll("ol ol").length).toBeGreaterThan(0);
    expect(appCss).toContain("counters(ordered-item");
  });

  it("colors highlighted title text through the standard text color control", () => {
    render(<App />);
    expect(screen.queryByLabelText("Title color")).toBeNull();
    const title = screen.getByTestId("doc-title");
    const textNode = title.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 7);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(title);

    fireEvent.change(screen.getByLabelText("Text color"), { target: { value: "#ff0000" } });
    expect(title.innerHTML).toContain("color: rgb(255, 0, 0)");
  });

  it("creates, renames, and deletes sidebar files only on explicit confirmation", async () => {
    const user = userEvent.setup();
    mockTauriFiles();
    vi.mocked(open).mockResolvedValue("/notes");
    const calls: any[] = [];
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      calls.push({ cmd, args });
      if (cmd === "list_directory") {
        return [
          { name: "a.md", path: "/notes/a.md", isDir: false, children: null },
          { name: "b.md", path: "/notes/b.md", isDir: false, children: null },
        ];
      }
      if (cmd === "read_text_file") return "# Existing\n";
      if (cmd === "default_notes_dir") return "/notes";
      return null;
    });

    render(<App />);
    await user.click(screen.getByTitle("Open folder (Cmd/Ctrl+Shift+O)"));
    expect(await screen.findByTestId("file-a.md")).toBeInTheDocument();

    // New file
    await user.click(screen.getByTestId("new-file-btn"));
    expect(screen.getByTestId("file-dialog")).toBeInTheDocument();
    await user.clear(screen.getByTestId("dialog-input"));
    await user.type(screen.getByTestId("dialog-input"), "new-note.md");
    await user.click(screen.getByTestId("dialog-confirm"));
    await waitFor(() => expect(calls.some((c) => c.cmd === "create_file" && c.args.path === "/notes/new-note.md")).toBe(true));

    // Rename file via context menu
    await user.click(screen.getByLabelText("Actions for a.md"));
    await user.click(screen.getByText("Rename"));
    await user.clear(screen.getByTestId("dialog-input"));
    await user.type(screen.getByTestId("dialog-input"), "renamed.md");
    await user.click(screen.getByTestId("dialog-confirm"));
    await waitFor(() => expect(calls.some((c) => c.cmd === "rename_path" && c.args.oldPath === "/notes/a.md" && c.args.newPath === "/notes/renamed.md")).toBe(true));

    // Cancel must abort deletion
    await user.click(screen.getByLabelText("Actions for b.md"));
    await user.click(screen.getByText("Delete"));
    expect(screen.getByTestId("file-dialog")).toHaveTextContent("Delete b.md?");
    await user.click(screen.getByTestId("dialog-cancel"));
    expect(calls.some((c) => c.cmd === "delete_path")).toBe(false);

    // Confirm performs deletion
    await user.click(screen.getByLabelText("Actions for b.md"));
    await user.click(screen.getByText("Delete"));
    await user.click(screen.getByTestId("dialog-confirm"));
    await waitFor(() => expect(calls.some((c) => c.cmd === "delete_path" && c.args.path === "/notes/b.md")).toBe(true));
  });

  it("manual save prompts path in browser fallback and persists content with title metadata", async () => {
    const user = userEvent.setup();
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("test-note.md");
    render(<App />);

    await user.click(screen.getAllByTitle("Save (Cmd/Ctrl+S)")[0]);

    await waitFor(() => {
      expect(screen.getByTestId("save-status")).toHaveTextContent("Saved");
    });
    const stored = localStorage.getItem("banana-doc:test-note.md");
    expect(stored).toBeTruthy();
    expect(stored).toContain("Untitled");
    promptSpy.mockRestore();
  });
});
