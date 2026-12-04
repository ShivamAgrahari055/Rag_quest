const API = window.location.origin;
const questionEl = document.getElementById("question");
const sendBtn = document.getElementById("sendBtn");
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

function escapeHtml(t) {
  if (!t) return "";
  return String(t)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatInline(text) {
  let html = escapeHtml(text);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return html;
}

function renderStructuredText(text) {
  const lines = String(text || "").split(/\r?\n/);
  const parts = [];
  let inList = false;
  let inSubList = false;

  const closeSubList = () => {
    if (inSubList) {
      parts.push("</ul>");
      inSubList = false;
    }
  };
  const closeList = () => {
    closeSubList();
    if (inList) {
      parts.push("</ul>");
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const subMatch = rawLine.match(/^\s{2,}[-*•◦]\s+(.*)$/);
    const topMatch = rawLine.match(/^\s*[-*•]\s+(.*)$/);

    if (subMatch) {
      if (!inList) {
        parts.push('<ul class="bullet-list">');
        inList = true;
      }
      if (!inSubList) {
        parts.push('<ul class="sub-bullet-list">');
        inSubList = true;
      }
      parts.push("<li>" + formatInline(subMatch[1]) + "</li>");
    } else if (topMatch) {
      closeSubList();
      if (!inList) {
        parts.push('<ul class="bullet-list">');
        inList = true;
      }
      parts.push("<li>" + formatInline(topMatch[1]) + "</li>");
    } else {
      closeList();
      parts.push("<p>" + formatInline(trimmed) + "</p>");
    }
  }

  closeList();
  return parts.join("");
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
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      throw new Error(errBody && errBody.error ? errBody.error : "Server error: " + res.status);
    }
    const data = await res.json();

    qTextEl.textContent = data.question;
    aTextEl.innerHTML = renderStructuredText(
      data.answer || "Insufficient evidence found in the dataset."
    );
    eListEl.innerHTML = "";
    if (data.evidence && data.evidence.length) {
      const ul = document.createElement("ul");
      ul.className = "bullet-list evidence-list";
      data.evidence.forEach((e) => {
        const item = document.createElement("li");
        item.className = "e-item";
        item.innerHTML =
          '<span class="e-source">' +
          escapeHtml(e.source) +
          "</span>" +
          (e.detail ? ": <span class=\"e-detail\">" + formatInline(e.detail) + "</span>" : "");
        ul.appendChild(item);
      });
      eListEl.appendChild(ul);
    } else {
      eListEl.innerHTML = '<div style="color:#6b7280;font-style:italic;">No sources cited.</div>';
    }
    showOutput();
  } catch (err) {
    typing.remove();
    showError("Error: " + err.message);
  }
}

sendBtn.addEventListener("click", ask);
questionEl.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });
