// markinator frontend. One textarea, one view, a few keys.

const { invoke, convertFileSrc } = window.__TAURI__.core;
const dialog = window.__TAURI__.dialog;
const opener = window.__TAURI__.opener;
const win = window.__TAURI__.window.getCurrentWindow();
const webview = window.__TAURI__.webview.getCurrentWebview();

const editor = document.getElementById("editor");
const view = document.getElementById("view");
const status = document.getElementById("status");
const statusMode = document.getElementById("status-mode");
const statusFile = document.getElementById("status-file");
const statusMsg = document.getElementById("status-msg");
const statusWords = document.getElementById("status-words");

const FILTERS = [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }];

let path = null; // absolute path of the open file, or null when untitled
let dirty = false;
let mode = "edit";
let zoom = 1;

// --- title and status ---

function fileName() {
  return path ? path.slice(path.lastIndexOf("/") + 1) : "Untitled";
}

function dirName() {
  return path ? path.slice(0, path.lastIndexOf("/")) : null;
}

function updateTitle() {
  win.setTitle(`${dirty ? "*" : ""}${fileName()} - markinator`);
  statusFile.textContent = fileName();
}

function setDirty(v) {
  if (dirty === v) return;
  dirty = v;
  updateTitle();
}

let statusTimer = null;
function showStatus() {
  status.hidden = false;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.hidden = true; }, 2000);
}

function message(text) {
  statusMsg.textContent = text;
  showStatus();
}

// A word is a run of non-space text with at least one letter or digit,
// so markdown marks like "#", "-" or "---" are not counted.
let wordsTimer = null;
function updateWords() {
  const n = (editor.value.match(/\S*[\p{L}\p{N}]\S*/gu) || []).length;
  statusWords.textContent = n === 1 ? "1 word" : `${n} words`;
}

// --- colors in edit mode ---
// Builds a colored copy of the text into #colors, which lies on top of the
// textarea. Line by line, with a few simple rules. Not a full markdown parser:
// a wrong color now and then is fine, the text itself is never changed.

const editWrap = document.getElementById("edit");
const colors = document.getElementById("colors");
const colorsText = document.getElementById("colors-text");
const COLOR_LIMIT = 200000; // bigger files stay plain, so typing stays fast

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function span(cls, s) {
  return `<span class="md-${cls}">${esc(s)}</span>`;
}

// `code`, **bold**, __bold__, ~~strike~~, *italic*, _italic_, [link](url), ![img](src), bare urls
const INLINE = /(`+)[^`]+?\1|\*\*[^*\n]+?\*\*|__[^_\n]+?__|~~[^~\n]+?~~|\*[^*\s][^*\n]*?\*|\b_[^_\s][^_\n]*?_\b|!?\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/[^\s<>)]+/g;

function inline(text) {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const t = m[0];
    out += esc(text.slice(last, m.index));
    if (t[0] === "`") out += span("code", t);
    else if (t.startsWith("**") || t.startsWith("__")) out += span("bold", t);
    else if (t.startsWith("~~")) out += span("strike", t);
    else if (t[0] === "*" || t[0] === "_") out += span("italic", t);
    else if (t[0] === "[" || t[0] === "!") {
      const i = t.indexOf("](") + 1;
      out += span("link", t.slice(0, i)) + span("url", t.slice(i));
    } else out += span("link", t);
    last = m.index + t.length;
  }
  return out + esc(text.slice(last));
}

// One line. `state.fence` is true inside a ``` code block.
function colorLine(l, state) {
  if (/^\s*(```|~~~)/.test(l)) {
    state.fence = !state.fence;
    return span("fence", l);
  }
  if (state.fence) return span("code", l);
  if (/^#{1,6}\s/.test(l)) return span("heading", l);
  if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) return span("rule", l);
  if (/^\s*>/.test(l)) return span("quote", l);
  const m = l.match(/^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s)?/);
  if (m) {
    return esc(m[1]) + span("list", m[2]) + esc(m[3]) + (m[4] ? span("list", m[4]) : "") + inline(l.slice(m[0].length));
  }
  if (/^\s*\|/.test(l)) return inline(l).replace(/\|/g, '<span class="md-rule">|</span>');
  return inline(l);
}

function paint() {
  const plain = editor.value.length > COLOR_LIMIT;
  editWrap.classList.toggle("plain", plain);
  if (plain) {
    colorsText.textContent = "";
    return;
  }
  const state = { fence: false };
  // The extra space keeps a last empty line, like the textarea shows it.
  colorsText.innerHTML = editor.value.split("\n").map((l) => colorLine(l, state)).join("\n") + " ";
  fitColors();
}

// Same size as the textarea without its scrollbar, and moved up by its scroll.
function fitColors() {
  colors.style.width = editor.clientWidth + "px";
  colors.style.height = editor.clientHeight + "px";
  slideColors();
}

function slideColors() {
  colorsText.style.transform = `translateY(${-editor.scrollTop}px)`;
}

editor.addEventListener("scroll", slideColors);
new ResizeObserver(fitColors).observe(editor);

// Keep the caret in sight, with one line of space, after typing or moving.
// WebKit's own scrolling sometimes leaves it just below the edge.
// The colored copy has the same layout, so the caret's line is found there.
function revealCaret() {
  if (editWrap.hidden || editWrap.classList.contains("plain")) return;
  slideColors();
  const pos = editor.selectionDirection === "backward" ? editor.selectionStart : editor.selectionEnd;
  // The colored copy has one extra space at the end, so a character always follows pos.
  const walker = document.createTreeWalker(colorsText, NodeFilter.SHOW_TEXT);
  let left = pos;
  let node;
  while ((node = walker.nextNode()) && left >= node.length) left -= node.length;
  if (!node) return;
  const range = document.createRange();
  range.setStart(node, left);
  range.setEnd(node, left + 1);
  const line = range.getBoundingClientRect();
  const box = editor.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(editor).paddingTop);
  if (line.bottom > box.bottom - pad) editor.scrollTop += line.bottom - (box.bottom - pad);
  else if (line.top < box.top + pad) editor.scrollTop -= box.top + pad - line.top;
  slideColors();
}

// After WebKit has done its own scrolling for this key. Not for shortcuts
// (Ctrl+E must keep the place) or for a lone Shift, Ctrl or Alt.
editor.addEventListener("keyup", (e) => {
  if (e.ctrlKey || e.altKey || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
  requestAnimationFrame(revealCaret);
});

// --- theme ---

function applyTheme(t) {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(t.colors)) {
    root.setProperty("--" + k.replace(/_/g, "-"), v);
  }
  root.setProperty("--font", `"${t.font}"`);
}

// --- modes ---

function scrollRatio(el) {
  const max = el.scrollHeight - el.clientHeight;
  return max > 0 ? el.scrollTop / max : 0;
}

function setScrollRatio(el, r) {
  el.scrollTop = r * (el.scrollHeight - el.clientHeight);
}

function fixLinks() {
  const dir = dirName();
  for (const img of view.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src");
    img.addEventListener("error", () => {
      const note = document.createElement("span");
      note.className = "img-missing";
      note.textContent = `Image not found: ${img.alt || src}`;
      note.title = src;
      img.replaceWith(note);
    }, { once: true });
    if (/^[a-z]+:/i.test(src)) continue;
    if (dir) img.src = convertFileSrc(src.startsWith("/") ? src : `${dir}/${src}`);
  }
  for (const code of view.querySelectorAll("pre code")) {
    hljs.highlightElement(code);
  }
}

async function renderView() {
  const text = editor.value;
  if (text.trim() === "") {
    view.textContent = "Empty. Press Ctrl+E to write.";
    view.classList.add("empty");
    return;
  }
  view.classList.remove("empty");
  view.innerHTML = await invoke("render", { text, dir: dirName() });
  fixLinks();
  if (!search.hidden) findHits();
}

async function setMode(m) {
  const from = mode === "edit" ? editor : view;
  const ratio = scrollRatio(from);
  mode = m;
  statusMode.textContent = m.toUpperCase();
  if (m === "view") {
    await renderView();
    editWrap.hidden = true;
    view.hidden = false;
    setScrollRatio(view, ratio);
    view.focus({ preventScroll: true }); // so arrow keys, Page Down and Space scroll the page
  } else {
    view.hidden = true;
    editWrap.hidden = false;
    setScrollRatio(editor, ratio);
    // Without preventScroll, WebKit jumps to the caret and the place is lost.
    editor.focus({ preventScroll: true });
  }
  if (!search.hidden) {
    findHits();
    showHit(0);
    searchInput.focus();
  }
}

function toggleMode() {
  setMode(mode === "edit" ? "view" : "edit");
}

// --- scroll memory ---
// Remembers where you were in each file (as a 0..1 ratio), for the last
// 100 files. Kept in the webview's local storage, shared by all windows.

const SCROLL_KEY = "scroll";
const SCROLL_MAX = 100;

function loadScrolls() {
  try {
    return JSON.parse(localStorage.getItem(SCROLL_KEY)) || {};
  } catch {
    return {};
  }
}

function saveScroll() {
  if (!path) return;
  const all = loadScrolls();
  delete all[path]; // re-add so it becomes the newest
  all[path] = scrollRatio(mode === "edit" ? editor : view);
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - SCROLL_MAX))) delete all[k];
  localStorage.setItem(SCROLL_KEY, JSON.stringify(all));
}

let scrollTimer = null;
function saveScrollSoon() {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(saveScroll, 500);
}
editor.addEventListener("scroll", saveScrollSoon);
view.addEventListener("scroll", saveScrollSoon);

// --- files ---

async function loadPath(p, startMode) {
  saveScroll();
  let loaded;
  try {
    loaded = await invoke("load_file", { path: p });
  } catch (e) {
    await invoke("show_error", { text: String(e) });
    loaded = null;
  }
  path = loaded ? loaded.path : null;
  editor.value = loaded ? loaded.text : "";
  editor.setSelectionRange(0, 0); // caret at the top, not at the end
  updateWords();
  paint();
  setDirty(false);
  updateTitle();
  invoke("watch_file", { path: loaded && loaded.exists ? path : null });
  if (loaded && loaded.exists) addRecent(path);
  if (loaded && !loaded.exists) {
    message("New file");
    await setMode("edit");
  } else {
    await setMode(startMode);
    const ratio = path && loadScrolls()[path];
    if (ratio) setScrollRatio(mode === "edit" ? editor : view, ratio);
  }
}

async function reloadFromDisk() {
  if (!path || dirty) return;
  let loaded;
  try {
    loaded = await invoke("load_file", { path });
  } catch {
    return;
  }
  if (!loaded.exists || loaded.text === editor.value) return;
  const ratio = scrollRatio(mode === "edit" ? editor : view);
  const [start, end] = [editor.selectionStart, editor.selectionEnd];
  editor.value = loaded.text;
  editor.setSelectionRange(Math.min(start, editor.value.length), Math.min(end, editor.value.length));
  updateWords();
  paint();
  if (mode === "view") await renderView();
  setScrollRatio(mode === "edit" ? editor : view, ratio);
}

async function save(as) {
  let target = path;
  if (as || !target) {
    target = await dialog.save({
      filters: FILTERS,
      defaultPath: path || `${dirName() || ""}/Untitled.md`.replace(/^\//, ""),
    });
    if (!target) return false;
  }
  try {
    path = await invoke("save_file", { path: target, text: editor.value });
  } catch (e) {
    await invoke("show_error", { text: String(e) });
    return false;
  }
  setDirty(false);
  updateTitle();
  invoke("watch_file", { path });
  addRecent(path);
  message("Saved");
  return true;
}

// --- export ---

// One standalone HTML file that looks like view mode: same CSS, the current
// theme colors, highlighted code. Images keep their relative paths, so they
// show when the file sits next to the note.
async function buildHtml() {
  const body = document.createElement("div");
  body.innerHTML = await invoke("render", { text: editor.value });
  for (const code of body.querySelectorAll("pre code")) hljs.highlightElement(code);
  const files = await Promise.all(["style.css", "vendor/highlight.css"].map((f) => fetch(f).then((r) => r.text())));
  const root = document.documentElement.style;
  const vars = [...root].filter((p) => p.startsWith("--")).map((p) => `${p}: ${root.getPropertyValue(p)};`).join(" ");
  const title = fileName().replace(/\.(md|markdown|txt)$/i, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
${files.join("\n")}
:root { ${vars} }
html, body { height: auto; overflow: auto; }
#view { height: auto; max-width: 50rem; margin: 0 auto; }
</style>
</head>
<body><div id="view">${body.innerHTML}</div></body>
</html>
`;
}

async function exportHtml() {
  const base = path ? path.replace(/\.(md|markdown|txt)$/i, "") : `${dirName() || ""}/Untitled`.replace(/^\//, "");
  const target = await dialog.save({ filters: [{ name: "HTML", extensions: ["html"] }], defaultPath: `${base}.html` });
  if (!target) return;
  try {
    await invoke("save_file", { path: target, text: await buildHtml() });
  } catch (e) {
    await invoke("show_error", { text: String(e) });
    return;
  }
  message("Exported");
}

// Print or save as PDF ("Print to File" in the dialog). Prints the rendered
// page; the print colors are in style.css (@media print).
async function printPage() {
  if (mode === "edit") await setMode("view");
  window.print();
}

// Ask about unsaved changes. Returns true when it is ok to go on.
async function confirmDiscard() {
  if (!dirty) return true;
  const r = await invoke("ask_save");
  if (r === "save") return save(false);
  return r === "discard";
}

// --- recent files (Ctrl+R) ---
// The last 10 files opened or saved, newest first. Kept in local storage,
// shared by all windows, like the scroll memory.

const RECENT_KEY = "recent";
const RECENT_MAX = 10;
const recent = document.getElementById("recent");
const recentList = document.getElementById("recent-list");
let recentFiles = [];
let recentPick = 0;

function loadRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
  } catch {
    return [];
  }
}

function addRecent(p) {
  const list = [p, ...loadRecent().filter((x) => x !== p)].slice(0, RECENT_MAX);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

function markPick() {
  for (const [i, li] of [...recentList.children].entries()) li.classList.toggle("pick", i === recentPick);
}

async function openRecent() {
  // Leave out the file in this window and files that are gone.
  const all = loadRecent().filter((p) => p !== path);
  const exists = await invoke("files_exist", { paths: all });
  recentFiles = all.filter((_, i) => exists[i]);
  if (recentFiles.length === 0) {
    message("No recent files");
    return;
  }
  recentList.replaceChildren(
    ...recentFiles.map((p, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      const dir = document.createElement("span");
      name.textContent = p.slice(p.lastIndexOf("/") + 1);
      dir.textContent = p.slice(0, p.lastIndexOf("/"));
      dir.className = "dir";
      li.append(name, dir);
      li.addEventListener("click", () => pickRecent(i));
      return li;
    }),
  );
  recentPick = 0;
  markPick();
  recent.hidden = false;
  recent.focus();
}

function closeRecent() {
  recent.hidden = true;
  (mode === "edit" ? editor : view).focus({ preventScroll: true });
}

async function pickRecent(i) {
  closeRecent();
  if (!(await confirmDiscard())) return;
  await loadPath(recentFiles[i], "view");
}

recent.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const step = e.key === "ArrowDown" ? 1 : -1;
    recentPick = (recentPick + step + recentFiles.length) % recentFiles.length;
    markPick();
  } else if (e.key === "Enter") pickRecent(recentPick);
  else if (e.key === "Escape") closeRecent();
  else return;
  e.preventDefault();
});

async function open() {
  if (!(await confirmDiscard())) return;
  const p = await dialog.open({ filters: FILTERS, multiple: false, directory: false });
  if (p) await loadPath(p, "view");
}

async function newDoc() {
  if (!(await confirmDiscard())) return;
  saveScroll();
  path = null;
  editor.value = "";
  updateWords();
  paint();
  setDirty(false);
  updateTitle();
  invoke("watch_file", { path: null });
  await setMode("edit");
}

async function quit() {
  if (!(await confirmDiscard())) return;
  saveScroll();
  win.destroy();
}

// --- links in view mode ---

view.addEventListener("click", async (e) => {
  const a = e.target.closest("a[href]");
  if (!a) return;
  const href = a.getAttribute("href");
  if (href.startsWith("#")) return;
  e.preventDefault();
  if (/^https?:/i.test(href)) {
    opener.openUrl(href);
    return;
  }
  if (/^[a-z]+:/i.test(href)) return;
  const clean = href.split("#")[0];
  if (!/\.(md|markdown)$/i.test(clean)) return;
  if (!(await confirmDiscard())) return;
  const dir = dirName();
  const target = clean.startsWith("/") || !dir ? clean : `${dir}/${clean}`;
  await loadPath(target, "view");
});

// --- keys ---

function setZoom(z) {
  zoom = Math.min(3, Math.max(0.5, z));
  webview.setZoom(zoom);
}

// --- search (Ctrl+F) ---

const search = document.getElementById("search");
const searchInput = document.getElementById("search-input");
const searchCount = document.getElementById("search-count");
let hits = []; // edit mode: [start, end] pairs. View mode: <mark> elements.
let hit = -1;

// Lower case for case-insensitive search. Keeps the text as is when lower
// casing would change its length, so positions stay right.
function fold(s) {
  const low = s.toLowerCase();
  return low.length === s.length ? low : s;
}

function clearMarks() {
  for (const m of view.querySelectorAll("mark.hit")) {
    const parent = m.parentNode;
    parent.replaceChild(document.createTextNode(m.textContent), m);
    parent.normalize();
  }
}

function findHits() {
  clearMarks();
  hits = [];
  hit = -1;
  const q = fold(searchInput.value);
  if (q) {
    if (mode === "edit") {
      const text = fold(editor.value);
      for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
        hits.push([i, i + q.length]);
      }
    } else {
      const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (let node of nodes) {
        for (let i = fold(node.data).indexOf(q); i !== -1; i = fold(node.data).indexOf(q)) {
          const found = node.splitText(i);
          node = found.splitText(q.length);
          const mark = document.createElement("mark");
          mark.className = "hit";
          found.replaceWith(mark);
          mark.append(found);
          hits.push(mark);
        }
      }
    }
  }
  searchCount.textContent = searchInput.value ? `0/${hits.length}` : "";
  editHit = null;
  placeHitBox();
}

// Where the text from `start` to `end` sits inside the editor, with the same
// wrapping. The textarea does not scroll to its selection by itself, and does
// not show the selection while the search box has focus, so we measure it.
function measureInEditor(start, end) {
  const css = getComputedStyle(editor);
  const mirror = document.createElement("div");
  for (const p of ["padding", "font", "lineHeight", "whiteSpace", "overflowWrap", "letterSpacing", "tabSize"]) {
    mirror.style[p] = css[p];
  }
  mirror.style.boxSizing = "border-box";
  mirror.style.width = editor.clientWidth + "px";
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.top = "0";
  mirror.textContent = editor.value.slice(0, start);
  const span = document.createElement("span");
  span.textContent = editor.value.slice(start, end);
  mirror.append(span);
  document.body.append(mirror);
  const box = { top: span.offsetTop, left: span.offsetLeft, width: span.offsetWidth, height: span.offsetHeight };
  mirror.remove();
  return box;
}

// Highlight box over the current match in edit mode.
const hitBox = document.getElementById("edit-hit");
let editHit = null;

function placeHitBox() {
  if (!editHit || mode !== "edit" || search.hidden) {
    hitBox.hidden = true;
    return;
  }
  hitBox.hidden = false;
  hitBox.style.top = editHit.top - editor.scrollTop + "px";
  hitBox.style.left = editHit.left + "px";
  hitBox.style.width = editHit.width + "px";
  hitBox.style.height = editHit.height + "px";
}

editor.addEventListener("scroll", placeHitBox);
editor.addEventListener("input", () => {
  editHit = null;
  placeHitBox();
});

function showHit(n) {
  if (hits.length === 0) return;
  hit = (n + hits.length) % hits.length;
  searchCount.textContent = `${hit + 1}/${hits.length}`;
  if (mode === "edit") {
    const [start, end] = hits[hit];
    editor.setSelectionRange(start, end);
    editHit = measureInEditor(start, end);
    editor.scrollTop = editHit.top - editor.clientHeight / 2;
    placeHitBox();
  } else {
    view.querySelector("mark.current")?.classList.remove("current");
    hits[hit].classList.add("current");
    hits[hit].scrollIntoView({ block: "center" });
  }
}

function openSearch() {
  search.hidden = false;
  searchInput.focus();
  searchInput.select();
  if (searchInput.value) {
    findHits();
    showHit(0);
  }
}

function closeSearch() {
  search.hidden = true;
  clearMarks();
  hits = [];
  editHit = null;
  placeHitBox();
  (mode === "edit" ? editor : view).focus();
}

searchInput.addEventListener("input", () => {
  findHits();
  showHit(0);
});

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closeSearch();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const next = hit + (e.shiftKey ? -1 : 1);
    // The text may have changed since the last search in edit mode.
    if (mode === "edit") findHits();
    showHit(next);
  }
});

window.addEventListener("keydown", (e) => {
  showStatus();
  if (!e.ctrlKey) {
    if (e.key === "Tab" && e.target === editor) {
      e.preventDefault();
      editor.setRangeText("  ", editor.selectionStart, editor.selectionEnd, "end");
      paint();
      setDirty(true);
    }
    return;
  }
  const key = e.key.toLowerCase();
  let handled = true;
  if (key === "e" && e.shiftKey) exportHtml();
  else if (key === "e") toggleMode();
  else if (key === "p") printPage();
  else if (key === "o") open();
  else if (key === "s") save(e.shiftKey);
  else if (key === "n") newDoc();
  else if (key === "q") quit();
  else if (key === "+" || key === "=") setZoom(zoom + 0.1);
  else if (key === "-") setZoom(zoom - 0.1);
  else if (key === "0") setZoom(1);
  else if (key === "f") openSearch();
  else if (key === "r") (recent.hidden ? openRecent() : closeRecent());
  else handled = false;
  if (handled) e.preventDefault();
});

window.addEventListener("mousemove", showStatus);
editor.addEventListener("input", () => {
  paint(); // right away: the textarea letters are invisible
  requestAnimationFrame(revealCaret);
  setDirty(true);
  // Wait for a short pause in typing, so big files stay fast.
  clearTimeout(wordsTimer);
  wordsTimer = setTimeout(updateWords, 300);
});
window.addEventListener("unhandledrejection", (e) => message(String(e.reason)));
window.addEventListener("error", (e) => message(e.message));

// --- start ---

let reloadTimer = null;
win.listen("file-changed", () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(reloadFromDisk, 150);
});
win.listen("theme", (ev) => applyTheme(ev.payload));
win.listen("close-requested", quit);

(async () => {
  applyTheme(await invoke("theme"));
  const start = await invoke("start");
  if (start.file) await loadPath(start.file, start.edit ? "edit" : "view");
  else await setMode("edit");
  updateTitle();
  showStatus();
  win.show();
})();
