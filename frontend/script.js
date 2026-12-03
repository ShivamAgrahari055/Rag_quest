const API = window.location.origin;
const questionEl = document.getElementById("question");
const sendBtn = document.getElementById("sendBtn");
const ingestBtn = document.getElementById("ingestBtn");
const ingestStatus = document.getElementById("ingestStatus");
const ingestResult = document.getElementById("ingestResult");
const outputEl = document.getElementById("output");
const errEl = document.getElementById("err");
const qTextEl = document.getElementById("qText");
const aTextEl = document.getElementById("aText");
const eListEl = document.getElementById("eList");

function showOutput() {
  outputEl.classList.remove("hidden");
  errEl.classList.add("hidden");
}
function showError(msg) {
  outputEl.classList.add("hidden");
  errEl.classList.remove("hidden");
  errEl.textContent = msg;
}
function clearOutput() {
  outputEl.classList.add("hidden");
  errEl.classList.add("hidden");
}

async function ask() {
  const q = questionEl.value.trim();
  if (!q) return;
  clearOutput();

  const typing = document.createElement("div");
  typing.className = "typing";
  typing.textContent = "Searching dataset and generating answer...";
  questionEl.parentNode.insertBefore(typing, sendBtn);

  try {
    const res = await fetch(API + "/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q }),
    });
    typing.remove();
    if (!res.ok) throw new Error("Server error: " + res.status);
    const data = await res.json();

    qTextEl.textContent = data.question;
    aTextEl.textContent = data.answer || "Insufficient evidence found in the dataset.";
    eListEl.innerHTML = "";
    if (data.evidence && data.evidence.length) {
      data.evidence.forEach((e) => {
        const item = document.createElement("div");
        item.className = "e-item";
        item.innerHTML = '<span class="e-source">' + escapeHtml(e.source) + '</span>: ' +
          '<span class="e-detail">' + escapeHtml(e.detail) + '</span>';
        eListEl.appendChild(item);
      });
    } else {
      eListEl.innerHTML = '<div style="color:#6b7280;font-style:italic;">No sources cited.</div>';
    }
    showOutput();
  } catch (err) {
    typing.remove();
    showError("Error: " + err.message);
  }
}

function escapeHtml(t) {
  if (!t) return "";
  return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

sendBtn.addEventListener("click", ask);
questionEl.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });

async function ingest() {
  ingestBtn.disabled = true;
  ingestStatus.textContent = "Indexing dataset...";
  ingestResult.className = "result-box hidden";
  try {
    const res = await fetch(API + "/ingest", { method: "POST" });
    if (!res.ok) throw new Error("Ingest failed: " + res.status);
    const data = await res.json();
    ingestResult.className = "result-box ok";
    ingestResult.textContent = "Indexed " + data.documents_indexed + " chunks from " + data.status + " sources.";
    ingestStatus.textContent = "Done.";
  } catch (err) {
    ingestResult.className = "result-box err";
    ingestResult.textContent = err.message;
    ingestStatus.textContent = "Failed.";
  } finally {
    ingestBtn.disabled = false;
  }
}

ingestBtn.addEventListener("click", ingest);
