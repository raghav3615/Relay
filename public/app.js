const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name) =>
  `<svg class="${name === "chevron-down" ? name : "icon-" + name}" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
for (const i of $$("[data-i]")) i.outerHTML = icon(i.dataset.i);
const theme = $("#theme");
function renderTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  theme.innerHTML = icon(dark ? "sun" : "moon");
  theme.title = dark ? "Switch to light theme" : "Switch to dark theme";
  theme.setAttribute("aria-label", theme.title);
}
renderTheme();
theme.onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  renderTheme();
  try {
    localStorage.setItem("relay.theme", root.dataset.theme);
  } catch {}
};
let accessToken = "";
const source = $("#source"),
  lang = $("#language"),
  auth = $("#auth"),
  download = $("#download"),
  gen = $("#generate");
const modal = $("#modal"),
  body = $("#modalBody");
let result,
  file,
  latest,
  active = "client",
  ai = false,
  busy = false,
  provider = {},
  historyItems = [],
  toastTimer;
const args = () => ({
  source: source.value,
  language: lang.value,
  auth: auth.value,
  apiKeyName: $("#keyName").value,
  ai,
});
const same = () =>
  result &&
  Object.entries(args()).every(([key, value]) => latest[key] === value);
const countLines = (s) => s.split("\n").length;
const numbers = (s) =>
  Array.from({ length: countLines(s) }, (_, i) => i + 1).join("\n");
const highlight = (s, type) =>
  s.length < 80000 && Prism.languages[type]
    ? Prism.highlight(s, Prism.languages[type], type)
    : esc(s);
function toast(text) {
  clearTimeout(toastTimer);
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  toastTimer = setTimeout(() => ($("#toast").hidden = true), 3200);
}
function dialog(title, content) {
  $("#modalTitle").textContent = title;
  body.innerHTML = content;
  modal.showModal();
}
$("#close").onclick = () => modal.close();
modal.onclick = (e) => {
  const rect = modal.getBoundingClientRect();
  if (
    e.target === modal &&
    (e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom)
  )
    modal.close();
};
function closeMenus() {
  for (const m of $$(".menu")) {
    m.hidden = true;
    m.previousElementSibling.setAttribute("aria-expanded", "false");
  }
}
for (const m of $$(".menu")) {
  m.previousElementSibling.onclick = (e) => {
    e.stopPropagation();
    const open = m.hidden;
    closeMenus();
    m.hidden = !open;
    m.previousElementSibling.setAttribute("aria-expanded", open);
  };
}
document.addEventListener("click", closeMenus);
function expand(button) {
  const panel = button.closest("#sourceBox,#viewer");
  const open = panel.classList.toggle("expanded");
  button.innerHTML = icon(open ? "minimize-2" : "maximize-2");
  button.title = open
    ? "Exit fullscreen"
    : panel.id === "viewer"
      ? "Expand file"
      : "Expand source";
  button.setAttribute("aria-label", button.title);
  if (panel.id === "sourceBox") source.focus();
}
for (const b of $$(".expand")) b.onclick = () => expand(b);
document.addEventListener("keydown", (e) => {
  if (modal.open) return;
  if (e.key === "Escape") {
    closeMenus();
    if ($(".expanded")) expand($(".expanded .expand"));
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    if ($(".expanded")) expand($(".expanded .expand"));
    gen.click();
  }
});
function sync() {
  $("#syntax").scrollTop = source.scrollTop;
  $("#syntax").scrollLeft = source.scrollLeft;
  $("#gutter").scrollTop = source.scrollTop;
}
function update() {
  const raw = source.value,
    text = raw.trim();
  const type = text.startsWith("{")
    ? "json"
    : /^openapi\s*:/m.test(text)
      ? "yaml"
      : "text";
  $("#syntax").innerHTML = highlight(raw, type) + "\n";
  $("#gutter").textContent = numbers(raw);
  $("#format").innerHTML =
    icon("braces") +
    (text
      ? { json: "JSON", yaml: "YAML", text: "Text / Markdown" }[type] +
        "<small>" +
        countLines(raw) +
        " lines</small>"
      : "JSON, YAML, Markdown");
  sync();
  status();
}
function setSource(value) {
  source.value = value.trimEnd();
  source.scrollTop = source.scrollLeft = 0;
  update();
}
source.oninput = update;
source.onscroll = sync;
$("#paste").onclick = () => {
  source.focus();
  source.select();
};
$("#clear").onclick = () => {
  setSource("");
  source.focus();
};
$("#upload").onclick = () => $("#file").click();
async function loadFile(f) {
  if (!f) return;
  try {
    if (f.size > 1e6) throw Error("File exceeds 1 MB.");
    const text = await f.text();
    if (text.includes("\x00")) throw Error("Choose a UTF-8 text file.");
    setSource(text);
    toast("Loaded " + f.name);
  } catch (e) {
    toast(e.message);
  }
}
$("#file").onchange = (e) => {
  loadFile(e.target.files[0]);
  e.target.value = "";
};
const edit = $("#sourceBox");
edit.ondragover = (e) => {
  e.preventDefault();
  edit.classList.add("over");
};
edit.ondragleave = () => edit.classList.remove("over");
edit.ondrop = (e) => {
  e.preventDefault();
  edit.classList.remove("over");
  loadFile(e.dataTransfer.files[0]);
};
$("#url").onclick = () => {
  dialog(
    "Import from URL",
    `<form id="import"><p>Use a direct HTTPS link to a public JSON, YAML or Markdown file that permits browser access (CORS).</p><label>Documentation URL<input type="url" required placeholder="https://example.com/openapi.json" id="link"></label><p class="error" role="alert"></p><button class="primary">Import documentation</button></form>`,
  );
  $("#link").focus();
  $("#import").onsubmit = async (e) => {
    e.preventDefault();
    const button = $("#import button");
    button.disabled = true;
    const error = $(".error");
    error.textContent = "";
    try {
      const url = new URL($("#link").value);
      if (url.protocol !== "https:" || url.username || url.password)
        throw Error("Provide an HTTPS URL without credentials.");
      const response = await fetch(url, {
        credentials: "omit",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        throw Error("HTTP " + response.status + ". Check the URL.");
      const reader = response.body.getReader();
      let bytes = 0,
        chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((bytes += value.length) > 1e6) {
          await reader.cancel();
          throw Error("Document exceeds 1 MB.");
        }
        chunks.push(value);
      }
      const text = await new Blob(chunks).text();
      if (/^\s*</.test(text))
        throw Error(
          "This looks like HTML. Paste the documentation text or link to the raw specification.",
        );
      if (button.isConnected && modal.open) {
        setSource(text);
        modal.close();
      }
    } catch (e) {
      error.textContent =
        e instanceof TypeError
          ? "Could not read that link. Check CORS permissions or upload the file."
          : e.message;
    } finally {
      button.disabled = false;
    }
  };
};
function config() {
  $("#keyLabel").hidden = auth.value !== "apiKey";
  $("#langIcon").className = lang.value === "python" ? "py" : "ts";
  $("#langIcon").textContent = lang.value === "python" ? "Py" : "TS";
  $("#modeText").textContent = ai ? "AI extraction" : "Local mode";
  status();
}
auth.onchange = lang.onchange = $("#keyName").oninput = config;
const starters = {
  "orbit.yaml": `openapi: 3.0.3
info:
  title: Orbit API
  version: 1.0.0
  description: Manage projects and tasks.

servers:
  - url: https://api.orbit.example/v1

security:
  - bearerAuth: []

paths:
  /projects:
    get:
      operationId: listProjects
      parameters:
        - { in: query, name: limit, schema: { type: integer, default: 20 } }
      responses:
        '200':
          description: Projects
          content:
            application/json:
              schema:
                type: array
                items: { $ref: '#/components/schemas/Project' }
    post:
      operationId: createProject
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/NewProject' }
      responses:
        '201': { $ref: '#/components/responses/Project' }
  /projects/{projectId}:
    parameters:
      - { $ref: '#/components/parameters/ProjectId' }
    get:
      operationId: getProject
      responses:
        '200': { $ref: '#/components/responses/Project' }
    delete:
      operationId: deleteProject
      responses:
        '204': { description: Deleted }
  /projects/{projectId}/tasks:
    get:
      operationId: listTasks
      parameters:
        - { $ref: '#/components/parameters/ProjectId' }
      responses:
        '200':
          description: Tasks
          content:
            application/json:
              schema:
                type: array
                items: { $ref: '#/components/schemas/Task' }

components:
  securitySchemes:
    bearerAuth: { type: http, scheme: bearer }
  parameters:
    ProjectId: { in: path, name: projectId, required: true, schema: { type: string } }
  responses:
    Project:
      description: Project details
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Project' }
  schemas:
    Project:
      type: object
      required: [id, name]
      properties:
        id: { type: string }
        name: { type: string }
        archived: { type: boolean }
    NewProject:
      type: object
      required: [name]
      properties:
        name: { type: string }
    Task:
      type: object
      required: [id, title, status]
      properties:
        id: { type: string }
        title: { type: string }
        status: { type: string, enum: [todo, active, done] }`,
  "catalog.json": `{
  "openapi": "3.1.0",
  "info": { "title": "Catalog API", "version": "2.0" },
  "servers": [{ "url": "https://catalog.example/api" }],
  "paths": {
    "/products/{id}": {
      "get": {
        "operationId": "findProduct",
        "parameters": [
          { "name": "id", "in": "path", "required": true, "schema": { "type": "integer" } }
        ],
        "responses": {
          "200": {
            "description": "Product details",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "required": ["id", "price"],
                  "properties": {
                    "id": { "type": "integer" },
                    "price": { "type": "number" }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}`,
  "weather.md": `# Weather API
Base URL: https://weather.example/v2
Authentication: API key in header X-API-Key

## GET /forecast/{city}
Query: days (integer), units (string)
Response 200: {"city": "London", "days": [{"high": 17.5, "rain": false}]}

## POST /alerts
Request: {"city": "London", "threshold": 25}
Response 201: {"id": "123", "active": true}`,
};
function example(name) {
  ai = false;
  accessToken = "";
  auth.value = "auto";
  setSource(starters[name]);
  config();
}
for (const el of $$("[data-example]"))
  el.onclick = () => example(el.dataset.example);
function status() {
  const valid = same();
  download.disabled = !valid || busy;
  gen.disabled = busy || !source.value.trim();
  if (busy) {
    $("#status").innerHTML =
      icon("loader-circle") +
      (ai ? "Extracting the API contract…" : "Generating files…");
    return;
  }
  if (!result) {
    $("#status").textContent = "Waiting for an integration";
    return;
  }
  const kind =
    result.auth
      .map((v) => ({ apiKey: "API key", bearer: "Bearer", basic: "Basic" })[v])
      .join(", ") || "No auth";
  const n = result.endpoints.length;
  $("#status").innerHTML =
    `<span class="${valid ? "ok" : "warn"}">${icon(valid ? "circle-check" : "circle-alert")}${valid ? "Generated" : "Out of date"}</span><b>·</b>${n} endpoint${n === 1 ? "" : "s"}<b>·</b>${kind}${kind === "No auth" ? "" : " auth"}<div class="grow"></div><button class="report">${result.warnings.length ? "Review notes" : "View details"}${icon("chevron-right")}</button>`;
  $(".report").onclick = () =>
    dialog(
      "Integration details",
      `<p>${esc(result.title)} · ${esc(result.format)} · ${Object.keys(result.files).length} files</p>${result.warnings.map((w) => "<p>" + esc(w) + "</p>").join("")}<h3>Endpoints</h3><pre>${result.endpoints.map((op) => op.method + " " + esc(op.path)).join("\n")}</pre><h3>Test after extracting the ZIP</h3><pre>${result.language === "python" ? "python -m unittest -v" : "npm test"}</pre><p>The generated tests use a temporary local server and synthetic credentials.</p>`,
    );
}
function badge(key) {
  if (key.endsWith(".ts")) return '<span class="ts">TS</span>';
  if (key.endsWith(".py")) return '<span class="py">Py</span>';
  return icon(key.endsWith(".json") ? "braces" : "file-text");
}
function show(key) {
  if (!result) return;
  const files = Object.keys(result.files);
  file = key;
  active =
    key === files[1]
      ? "models"
      : key === files[2]
        ? "auth"
        : key === files[3]
          ? "test"
          : "client";
  $("#viewer").hidden = false;
  $(".fileList").hidden = true;
  $("#empty").hidden = true;
  for (const b of $$("[data-tab]")) {
    b.classList.toggle("selected", b.dataset.tab === active);
    b.setAttribute("aria-pressed", b.dataset.tab === active);
  }
  $("#filename").innerHTML = badge(key) + esc(key) + icon("chevron-down");
  $("#fileMenu").innerHTML = files
    .map(
      (k, i) =>
        `<button class="${k === key ? "selected" : ""}" data-file="${i}">${badge(k)}${esc(k)}</button>`,
    )
    .join("");
  const code = result.files[key].trimEnd();
  $("#codeNumbers").textContent = numbers(code);
  const type = {
    ts: "typescript",
    py: "python",
    mjs: "javascript",
    json: "json",
  }[key.split(".").at(-1)];
  $("#code").innerHTML = highlight(code, type);
  $("#codeScroll").scrollTo(0, 0);
}
for (const panel of [$("#fileMenu"), $(".fileList")])
  panel.onclick = (e) => {
    const b = e.target.closest("[data-file]");
    if (b) show(Object.keys(result.files)[+b.dataset.file]);
  };
for (const b of $$("[data-tab]"))
  b.onclick = () => {
    if (!result) return;
    const files = Object.keys(result.files);
    if (b.dataset.tab !== "all")
      return show(
        files[{ client: 0, models: 1, auth: 2, test: 3 }[b.dataset.tab]],
      );
    $("#viewer").hidden = true;
    $(".fileList").hidden = false;
    for (const el of $$("[data-tab]")) {
      el.classList.toggle("selected", el === b);
      el.setAttribute("aria-pressed", el === b);
    }
    $(".fileList").innerHTML = files
      .map(
        (key, i) =>
          `<button data-file="${i}">${badge(key)}${esc(key)}<small>${countLines(result.files[key].trimEnd())} lines</small>${icon("chevron-right")}</button>`,
      )
      .join("");
  };
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(result.files[file]);
    toast("Copied " + file);
  } catch {
    toast("Clipboard unavailable. Select the code and copy it manually.");
  }
};
download.onclick = () => {
  if (!same()) return;
  const bytes = fflate.zipSync(
    Object.fromEntries(
      Object.entries(result.files).map(([k, v]) => [k, fflate.strToU8(v)]),
    ),
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  a.download = result.name + ".zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
function render() {
  $("#count").textContent = Object.keys(result.files).length;
  show(Object.keys(result.files)[0]);
  status();
}
function generateLocally(request) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/generator.js");
    const finish = (result, error) => {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(new Error(error));
      else resolve(result);
    };
    const timer = setTimeout(
      () =>
        finish(
          null,
          "Processing took too long. Split your document into smaller sections.",
        ),
      30000,
    );
    worker.onerror = () =>
      finish(
        null,
        "Could not start the generator. Reload the studio and try again.",
      );
    worker.onmessage = ({ data }) => finish(data.result, data.error);
    worker.postMessage(request);
  });
}
async function generateWithAI(request) {
  const headers = { "Content-Type": "application/json" };
  if (provider.requiresToken) headers.Authorization = "Bearer " + accessToken;
  const response = await fetch("/api/generate", {
    method: "POST",
    headers,
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(105000),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    accessToken = "";
    ai = false;
    config();
    throw Error(
      "Access denied. Enable AI extraction again with a valid studio access token.",
    );
  }
  if (!response.ok)
    throw Error(data.error || "The AI provider is unavailable.");
  return data;
}
async function generate(save = true) {
  if (busy) return;
  busy = true;
  status();
  const request = args();
  gen.querySelector("span").textContent = "Generating…";
  try {
    const data = await (request.ai
      ? generateWithAI(request)
      : generateLocally(request));
    latest = request;
    result = data;
    render();
    if (save && same()) {
      historyItems.unshift({
        latest,
        result,
        time: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      });
      historyItems.length = Math.min(historyItems.length, 10);
      if (matchMedia("(max-width:930px)").matches)
        $(".outputPanel").scrollIntoView({ behavior: "smooth" });
      toast("Generated " + Object.keys(result.files).length + " files");
    }
  } catch (e) {
    if (!result) empty();
    dialog(
      "Generation failed",
      '<p class="error">' +
        esc(e.message) +
        "</p><p>Check your source and try again. See Docs for supported formats.</p>",
    );
  } finally {
    busy = false;
    gen.querySelector("span").textContent = "Generate SDK";
    status();
  }
}
gen.onclick = () => generate();
function empty() {
  result = latest = file = null;
  $("#viewer").hidden = $(".fileList").hidden = true;
  $("#empty").hidden = false;
  $("#count").textContent = "0";
  status();
}
$("#history").onclick = () => {
  dialog(
    "Generation history",
    '<p>The last 10 generations stay in this tab until you refresh.</p><div class="rows">' +
      historyItems
        .map(
          ({ result: r, time }, i) =>
            `<button data-restore="${i}">${icon("history")}${esc(r.title)}<small>${r.language} · ${esc(time)}</small></button>`,
        )
        .join("") +
      "</div>" +
      (historyItems.length
        ? '<button class="textButton" id="forget">Clear history</button>'
        : "<h3>No saved generations yet</h3>"),
  );
  for (const b of $$("[data-restore]"))
    b.onclick = () => {
      ({ latest, result } = historyItems[+b.dataset.restore]);
      lang.value = latest.language;
      auth.value = latest.auth;
      $("#keyName").value = latest.apiKeyName;
      ai = latest.ai && (!provider.requiresToken || !!accessToken);
      setSource(latest.source);
      config();
      render();
      modal.close();
    };
  if ($("#forget"))
    $("#forget").onclick = () => {
      historyItems = [];
      modal.close();
    };
};
$("#studio").onclick = () => source.focus();
$("#docs").onclick = () =>
  dialog(
    "Using Relay",
    `
<h3>1. Add API documentation</h3><p>Paste or upload OpenAPI 3.0/3.1 JSON or YAML (up to 1 MB). Use local schema references and JSON payloads. Public HTTPS links need CORS support.</p>
<h3>2. Choose how to read the docs</h3><p>Local mode also reads Markdown like this. The AI option in the top bar extracts a contract from less structured prose.</p>
<pre># Tasks API
Base URL: https://api.example.com
Authentication: Bearer

## GET /tasks/{id}
Query: verbose (boolean)
Response 200:
\`\`\`json
{"id": "123", "done": false}
\`\`\`</pre>
<h3>3. Generate and review</h3><p>Auto-detect uses each operation’s security requirements. Overrides apply to all operations. Enter credentials only in your application. Review inferred types, authentication, and server URLs before use.</p>
<h3>4. Download and test</h3><p>Extract the ZIP and run the tests from that directory. See README.md for a working client example.</p>
<pre>Node.js 22.18+     npm test
Python 3.11+       python -m unittest -v</pre>`,
  );
$("#mode").onclick = () => {
  dialog(
    "Documentation processing",
    `<p>Local mode processes OpenAPI and structured Markdown in this browser.</p>
  <h3>AI extraction</h3>${provider.enabled ? "<p>Generating in AI mode sends your source to <strong>" + esc(provider.provider) + "</strong> using " + esc(provider.model) + ". Remove credentials and sensitive information first. Review the extracted openapi.json before using the SDK.</p>" : "<p>For unstructured docs, configure an OpenAI-compatible provider in the server environment and restart Relay. See the project README for details.</p><pre>OPENAI_API_KEY=…\n\n# Or use a custom provider\nRELAY_AI_URL=…\nRELAY_AI_MODEL=…\nRELAY_AI_KEY=…</pre>"}
  ${provider.requiresToken && !ai ? '<label>Studio access token<input id="accessToken" type="password" autocomplete="off" required></label>' : ""}
  <button class="primary" id="switchMode">${ai ? "Use local mode" : provider.enabled ? "Enable AI extraction" : "Continue in local mode"}</button>`,
  );
  $("#switchMode").onclick = () => {
    if ($("#accessToken")) {
      accessToken = $("#accessToken").value.trim();
      if (!accessToken) return $("#accessToken").reportValidity();
      $("#accessToken").value = "";
    } else accessToken = "";
    ai = provider.enabled && !ai;
    config();
    modal.close();
  };
};
empty();
if (document.querySelector('meta[name="relay-api"]'))
  fetch("/api/status")
    .then((r) => r.json())
    .then((data) => (provider = data))
    .catch(() => toast("Unable to read server settings."));
if (source.value) {
  update();
} else {
  example("orbit.yaml");
  generate(false);
}
