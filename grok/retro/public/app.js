/**
 * Team Retro Board — zero-build frontend (§8).
 * Full-page navigation only; path is read on load (not SPA routing).
 */

// ── Persistence (§8.5) ──────────────────────────────────────────────

const NAME_KEY = "retro:displayName";
const participantKey = (boardId) => `retro:participant:${boardId}`;

function getRememberedName() {
  try {
    return localStorage.getItem(NAME_KEY) || "";
  } catch {
    return "";
  }
}

function setRememberedName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}

function getParticipantId(boardId) {
  try {
    return localStorage.getItem(participantKey(boardId)) || null;
  } catch {
    return null;
  }
}

function setParticipantId(boardId, id) {
  try {
    localStorage.setItem(participantKey(boardId), id);
  } catch {
    /* ignore */
  }
}

// ── Avatar color: deterministic hash of name (§8.4) ─────────────────

function avatarColor(name) {
  let h = 0;
  const s = String(name || "");
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  const hue = Math.abs(h) % 360;
  return `hsl(${hue} 62% 58%)`;
}

function avatarLetter(name) {
  const t = (name || "?").trim();
  return (t[0] || "?").toUpperCase();
}

// ── API helpers ─────────────────────────────────────────────────────

async function api(method, path, body) {
  const opts = {
    method,
    headers: {},
  };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  let data = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  return { res, data, status: res.status };
}

// ── Path ────────────────────────────────────────────────────────────

function boardIdFromPath() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return null;
  // First path segment is the board id (no route table)
  const seg = path.slice(1).split("/")[0];
  return seg ? decodeURIComponent(seg) : null;
}

// ── Landing view (§8.2) ─────────────────────────────────────────────

function renderLanding(root) {
  const remembered = getRememberedName();
  root.innerHTML = `
    <main class="landing">
      <h1>Team Retro Board</h1>
      <p class="tagline">No signup. Create a board, share the link, talk it through.</p>
      <div class="landing-cards">
        <section class="panel">
          <h2>Create a board</h2>
          <form id="create-form" novalidate>
            <div class="field">
              <label for="create-name">Your name</label>
              <input id="create-name" type="text" name="name" autocomplete="nickname"
                maxlength="40" value="${escapeAttr(remembered)}" />
            </div>
            <button type="submit">Create board</button>
            <div class="error-msg" id="create-error" aria-live="polite"></div>
          </form>
        </section>
        <section class="panel">
          <h2>Join a board</h2>
          <form id="join-form" novalidate>
            <div class="field">
              <label for="join-name">Your name</label>
              <input id="join-name" type="text" name="name" autocomplete="nickname"
                maxlength="40" value="${escapeAttr(remembered)}" />
            </div>
            <div class="field">
              <label for="join-code">Board code</label>
              <input id="join-code" type="text" name="code" autocomplete="off"
                placeholder="e.g. brave-otter-482" />
            </div>
            <button type="submit">Join board</button>
            <div class="error-msg" id="join-error" aria-live="polite"></div>
          </form>
        </section>
      </div>
    </main>
  `;

  root.querySelector("#create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = root.querySelector("#create-error");
    errEl.textContent = "";
    const name = root.querySelector("#create-name").value;
    if (!name) {
      errEl.textContent = "Enter your name first.";
      return;
    }
    const { res, data, status } = await api("POST", "/api/boards", { name });
    if (status === 201 && data?.boardId && data?.participantId) {
      setRememberedName(name.trim().slice(0, 40) || name);
      setParticipantId(data.boardId, data.participantId);
      // Full page navigation (§8.1 / §2.8)
      location.href = `/${encodeURIComponent(data.boardId)}`;
      return;
    }
    errEl.textContent = "Could not create board. Try again.";
  });

  root.querySelector("#join-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = root.querySelector("#join-error");
    errEl.textContent = "";
    const name = root.querySelector("#join-name").value;
    const code = root.querySelector("#join-code").value.trim();
    if (!name) {
      errEl.textContent = "Enter your name first.";
      return;
    }
    if (!code) {
      errEl.textContent = "Enter a board code.";
      return;
    }
    const { status, data } = await api(
      "POST",
      `/api/boards/${encodeURIComponent(code)}/join`,
      { name }
    );
    if (status === 200 && data?.participantId) {
      setRememberedName(name.trim().slice(0, 40) || name);
      setParticipantId(code, data.participantId);
      location.href = `/${encodeURIComponent(code)}`;
      return;
    }
    if (status === 404) {
      errEl.textContent = "Board not found.";
      return;
    }
    errEl.textContent = "Could not join board.";
  });
}

// ── Board view (§8.3) ───────────────────────────────────────────────

function renderBoard(root, boardId) {
  let board = null;
  let columnsBuilt = false;
  let participantId = getParticipantId(boardId);
  let receivedStateOnce = false;
  /** @type {EventSource | null} */
  let es = null;

  root.innerHTML = `
    <div class="board-shell">
      <header class="board-header">
        <div class="board-code" id="board-code">${escapeHtml(boardId)}</div>
        <div class="board-header-actions">
          <button type="button" class="secondary" id="copy-link">Copy invite link</button>
          <button type="button" id="reveal-btn">Reveal cards</button>
        </div>
      </header>
      <div class="participants" id="participants" aria-label="Participants"></div>
      <div class="columns" id="columns"></div>
    </div>
    <div class="join-overlay ${participantId ? "hidden" : ""}" id="join-overlay">
      <div class="join-modal">
        <h2>Join this board</h2>
        <p>Enter your name to add cards and participate.</p>
        <form id="gate-form" novalidate>
          <div class="field">
            <label for="gate-name">Your name</label>
            <input id="gate-name" type="text" autocomplete="nickname" maxlength="40"
              value="${escapeAttr(getRememberedName())}" />
          </div>
          <button type="submit">Join</button>
          <div class="error-msg" id="gate-error" aria-live="polite"></div>
        </form>
      </div>
    </div>
  `;

  const copyBtn = root.querySelector("#copy-link");
  const revealBtn = root.querySelector("#reveal-btn");
  const overlay = root.querySelector("#join-overlay");
  const originalCopyLabel = copyBtn.textContent;

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      // fallback
      const ta = document.createElement("textarea");
      ta.value = location.href;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    copyBtn.textContent = "Copied!";
    setTimeout(() => {
      copyBtn.textContent = originalCopyLabel;
    }, 1500);
  });

  revealBtn.addEventListener("click", async () => {
    const pid = getParticipantId(boardId);
    if (!pid) return;
    await api("POST", `/api/boards/${encodeURIComponent(boardId)}/reveal`, {
      participantId: pid,
    });
    // State arrives via stream
  });

  root.querySelector("#gate-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = root.querySelector("#gate-error");
    errEl.textContent = "";
    const name = root.querySelector("#gate-name").value;
    if (!name) {
      errEl.textContent = "Enter your name first.";
      return;
    }
    const { status, data } = await api(
      "POST",
      `/api/boards/${encodeURIComponent(boardId)}/join`,
      { name }
    );
    if (status === 200 && data?.participantId) {
      setRememberedName(name.trim().slice(0, 40) || name);
      setParticipantId(boardId, data.participantId);
      participantId = data.participantId;
      overlay.classList.add("hidden");
      // Re-render with new participant identity (visibility / delete controls)
      if (board) renderBoardState();
      return;
    }
    if (status === 404) {
      errEl.textContent = "Board not found.";
      return;
    }
    errEl.textContent = "Could not join board.";
  });

  function buildColumns(columns) {
    const el = root.querySelector("#columns");
    el.innerHTML = "";
    for (const col of columns) {
      const panel = document.createElement("section");
      panel.className = "column";
      panel.dataset.columnId = col.id;
      panel.innerHTML = `
        <h2 class="column-title">${escapeHtml(col.title)}</h2>
        <div class="column-count" data-count>0 cards</div>
        <form class="add-card-form" data-column-id="${escapeAttr(col.id)}">
          <input type="text" name="text" placeholder="Add a card…" maxlength="280" autocomplete="off" />
          <button type="submit">Add</button>
        </form>
        <div class="card-list" data-cards></div>
      `;
      // Exactly one commit path: form submit only (§8.3)
      panel.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const input = form.querySelector('input[name="text"]');
        const text = input.value.trim();
        if (!text) return;
        const pid = getParticipantId(boardId);
        if (!pid) return;
        input.value = ""; // optimistic clear before network
        await api("POST", `/api/boards/${encodeURIComponent(boardId)}/cards`, {
          participantId: pid,
          columnId: col.id,
          text,
        });
      });
      el.appendChild(panel);
    }
    columnsBuilt = true;
  }

  function renderBoardState() {
    if (!board) return;
    participantId = getParticipantId(boardId);

    if (!columnsBuilt && Array.isArray(board.columns)) {
      buildColumns(board.columns);
    }

    // Reveal button state
    if (board.revealed) {
      revealBtn.disabled = true;
      revealBtn.textContent = "Cards revealed";
    } else {
      revealBtn.disabled = !participantId;
      revealBtn.textContent = "Reveal cards";
    }

    // Participants in insertion order (object key order)
    const strip = root.querySelector("#participants");
    strip.innerHTML = "";
    const parts = board.participants || {};
    for (const [id, p] of Object.entries(parts)) {
      const name = p?.name ?? "";
      const chip = document.createElement("div");
      chip.className = "participant-chip";
      const letter = avatarLetter(name);
      const color = avatarColor(name);
      const isYou = participantId && id === participantId;
      chip.innerHTML = `
        <span class="avatar" style="background:${color}">${escapeHtml(letter)}</span>
        <span class="participant-name">${escapeHtml(name || "—")}${
          isYou ? ' <span class="you-suffix">(you)</span>' : ""
        }</span>
      `;
      strip.appendChild(chip);
    }

    // Cards per column, sorted by createdAt ascending
    const cards = Object.values(board.cards || {});
    for (const col of board.columns || []) {
      const panel = root.querySelector(
        `.column[data-column-id="${cssEscape(col.id)}"]`
      );
      if (!panel) continue;
      const inCol = cards
        .filter((c) => c.columnId === col.id)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const countEl = panel.querySelector("[data-count]");
      const n = inCol.length;
      countEl.textContent = n === 1 ? "1 card" : `${n} cards`;

      const list = panel.querySelector("[data-cards]");
      list.innerHTML = "";
      for (const card of inCol) {
        const visible =
          board.revealed === true ||
          (participantId != null && card.authorId === participantId);
        if (!visible) {
          const ph = document.createElement("div");
          ph.className = "card-placeholder";
          ph.setAttribute("aria-label", "Hidden card");
          list.appendChild(ph);
          continue;
        }
        const authorName =
          board.participants?.[card.authorId]?.name ?? "Unknown";
        const isMine = participantId && card.authorId === participantId;
        const el = document.createElement("article");
        el.className = "card";
        el.dataset.cardId = card.id;
        el.innerHTML = `
          <p class="card-text"></p>
          <div class="card-meta">
            <span class="card-author"></span>
            ${isMine ? '<button type="button" class="danger card-delete">Delete</button>' : ""}
          </div>
        `;
        el.querySelector(".card-text").textContent = card.text ?? "";
        el.querySelector(".card-author").textContent =
          authorName + (isMine ? " (you)" : "");
        if (isMine) {
          el.querySelector(".card-delete").addEventListener("click", async () => {
            const pid = getParticipantId(boardId);
            if (!pid) return;
            await api(
              "DELETE",
              `/api/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(card.id)}`,
              { participantId: pid }
            );
          });
        }
        list.appendChild(el);
      }
    }
  }

  function showFatal() {
    if (es) {
      es.close();
      es = null;
    }
    root.innerHTML = `
      <div class="fatal">
        <h1>Board not found</h1>
        <p>This board may have expired or the link is invalid.</p>
        <a href="/">Back to home</a>
      </div>
    `;
  }

  // Live stream (§5 / §8.6)
  function connectStream() {
    es = new EventSource(`/api/boards/${encodeURIComponent(boardId)}/stream`);
    es.onmessage = (ev) => {
      try {
        board = JSON.parse(ev.data);
        receivedStateOnce = true;
        renderBoardState();
      } catch {
        /* ignore bad payload */
      }
    };
    es.onerror = () => {
      // Fatal only if no state ever received (§8.3)
      if (!receivedStateOnce) {
        // EventSource fires error on 404; give a brief moment then check
        // If still no state, enter fatal. Native EventSource will keep
        // reconnecting; we close and show fatal when first open failed.
        setTimeout(() => {
          if (!receivedStateOnce) {
            showFatal();
          }
        }, 400);
      }
      // else: transport recovers on its own (§5.6)
    };
  }

  connectStream();
}

// ── Helpers ─────────────────────────────────────────────────────────

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

function cssEscape(s) {
  // Minimal escape for attribute selectors
  if (typeof CSS !== "undefined" && CSS.escape) return CSS.escape(s);
  return String(s).replace(/["\\]/g, "\\$&");
}

// ── Boot ────────────────────────────────────────────────────────────

const root = document.getElementById("app");
const boardId = boardIdFromPath();
if (boardId == null) {
  renderLanding(root);
} else {
  renderBoard(root, boardId);
}
