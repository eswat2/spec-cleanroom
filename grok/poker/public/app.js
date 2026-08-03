/**
 * Planning Poker client — zero build step, plain ES modules (§2.7, §8).
 * Full-page navigation only (no client-side router).
 */

const NAME_KEY = 'pp:name';
const participantKey = (roomId) => `pp:participant:${roomId}`;

function getRememberedName() {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

function setRememberedName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // ignore quota / private mode
  }
}

function getParticipantId(roomId) {
  try {
    return localStorage.getItem(participantKey(roomId)) || '';
  } catch {
    return '';
  }
}

function setParticipantId(roomId, id) {
  try {
    localStorage.setItem(participantKey(roomId), id);
  } catch {
    // ignore
  }
}

/** Deterministic avatar color from name (§8.4). */
function colorForName(name) {
  let h = 0;
  const s = String(name || '');
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  const hue = h % 360;
  const sat = 55 + (h % 25);
  const light = 58 + (h % 12);
  return `hsl(${hue} ${sat}% ${light}%)`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { res, data };
}

// ——— Landing view ———
function initLanding() {
  const root = document.getElementById('view-landing');
  if (!root) return;
  root.hidden = false;

  const remembered = getRememberedName();
  const createName = root.querySelector('#create-name');
  const joinName = root.querySelector('#join-name');
  if (createName) createName.value = remembered;
  if (joinName) joinName.value = remembered;

  root.querySelector('#form-create')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = root.querySelector('#create-name');
    const errEl = root.querySelector('#create-error');
    errEl.textContent = '';
    const name = (nameInput.value || '').trim();
    if (!name) {
      errEl.textContent = 'Enter your name first.';
      return;
    }
    const { res, data } = await api('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      errEl.textContent = data?.error || 'Something went wrong. Try again.';
      return;
    }
    setRememberedName(name.slice(0, 40));
    setParticipantId(data.roomId, data.participantId);
    // Full page navigation (§2.8)
    window.location.href = `/${encodeURIComponent(data.roomId)}`;
  });

  root.querySelector('#form-join')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = root.querySelector('#join-name');
    const codeInput = root.querySelector('#join-code');
    const nameErr = root.querySelector('#join-name-error');
    const codeErr = root.querySelector('#join-code-error');
    const formErr = root.querySelector('#join-error');
    nameErr.textContent = '';
    codeErr.textContent = '';
    formErr.textContent = '';

    const name = (nameInput.value || '').trim();
    const code = (codeInput.value || '').trim();
    let bad = false;
    if (!name) {
      nameErr.textContent = 'Enter your name first.';
      bad = true;
    }
    if (!code) {
      codeErr.textContent = 'Enter a room code.';
      bad = true;
    }
    if (bad) return;

    const { res, data } = await api(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    if (res.status === 404) {
      formErr.textContent = 'Room not found.';
      return;
    }
    if (!res.ok) {
      formErr.textContent = data?.error || 'Something went wrong. Try again.';
      return;
    }
    setRememberedName(name.slice(0, 40));
    setParticipantId(code, data.participantId);
    window.location.href = `/${encodeURIComponent(code)}`;
  });
}

// ——— Room view ———
function initRoom(roomId) {
  const root = document.getElementById('view-room');
  const fatal = document.getElementById('view-fatal');
  if (!root) return;
  root.hidden = false;

  let room = null;
  let deckBuilt = false;
  let hasReceivedState = false;
  let streamFailedBeforeState = false;

  const els = {
    code: root.querySelector('#room-code'),
    copyBtn: root.querySelector('#copy-link'),
    topic: root.querySelector('#topic-input'),
    participants: root.querySelector('#participants'),
    stats: root.querySelector('#stats'),
    revealBtn: root.querySelector('#btn-reveal'),
    newRoundBtn: root.querySelector('#btn-new-round'),
    deck: root.querySelector('#deck'),
    joinOverlay: root.querySelector('#join-overlay'),
    joinForm: root.querySelector('#form-join-gate'),
    joinName: root.querySelector('#gate-name'),
    joinError: root.querySelector('#gate-error'),
  };

  els.code.textContent = roomId;

  function myParticipantId() {
    return getParticipantId(roomId);
  }

  function updateJoinGate() {
    const hasId = Boolean(myParticipantId());
    // Explicit hidden class + attribute so display:none always wins (§8.3)
    if (hasId) {
      els.joinOverlay.hidden = true;
      els.joinOverlay.classList.add('hidden');
    } else {
      els.joinOverlay.hidden = false;
      els.joinOverlay.classList.remove('hidden');
      if (els.joinName && !els.joinName.value) {
        els.joinName.value = getRememberedName();
      }
    }
  }

  function buildDeckOnce(deck) {
    if (deckBuilt) return;
    deckBuilt = true;
    els.deck.innerHTML = '';
    for (const value of deck) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card';
      btn.dataset.value = JSON.stringify(value);

      if (value === '♠') {
        btn.classList.add('card--special');
        btn.title = 'Wildcard — no estimate applies';
        btn.setAttribute('aria-label', 'Wildcard — no estimate applies');
        btn.innerHTML =
          '<span class="card__glyph" aria-hidden="true">★</span><span class="card__label">wild</span>';
      } else if (value === '?') {
        btn.classList.add('card--special');
        btn.title = 'Need more info / pass';
        btn.setAttribute('aria-label', 'Need more info / pass');
        btn.innerHTML =
          '<span class="card__glyph" aria-hidden="true">?</span><span class="card__label">pass</span>';
      } else {
        btn.textContent = String(value);
        btn.title = String(value);
      }

      btn.addEventListener('click', async () => {
        const pid = myParticipantId();
        if (!pid) return;
        // Optimistic visual select; re-derived from server on next update
        markSelectedCard(value);
        await api(`/api/rooms/${encodeURIComponent(roomId)}/vote`, {
          method: 'POST',
          body: JSON.stringify({ participantId: pid, value }),
        });
      });

      els.deck.appendChild(btn);
    }
  }

  function markSelectedCard(value) {
    for (const btn of els.deck.querySelectorAll('.card')) {
      let cardVal;
      try {
        cardVal = JSON.parse(btn.dataset.value);
      } catch {
        cardVal = btn.dataset.value;
      }
      const selected =
        cardVal === value ||
        (typeof cardVal === 'number' && typeof value === 'number' && cardVal === value) ||
        String(cardVal) === String(value);
      btn.classList.toggle('card--selected', selected);
    }
  }

  function renderParticipants() {
    if (!room) return;
    const pid = myParticipantId();
    els.participants.innerHTML = '';

    // Object key order as provided by state (§8.4)
    for (const [id, p] of Object.entries(room.participants || {})) {
      const li = document.createElement('li');
      li.className = 'participant';

      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.style.background = colorForName(p.name);
      avatar.textContent = (p.name || '?').trim().charAt(0).toUpperCase() || '?';

      const nameEl = document.createElement('div');
      nameEl.className = 'participant__name';
      nameEl.textContent = p.name || '';
      if (id === pid) {
        const you = document.createElement('span');
        you.className = 'participant__you';
        you.textContent = ' (you)';
        nameEl.appendChild(you);
      }

      const ind = document.createElement('div');
      ind.className = 'vote-indicator';
      if (p.vote == null) {
        // empty footprint — no glyph
        ind.innerHTML = '&nbsp;';
        if (room.revealed) {
          ind.textContent = '—';
          ind.classList.add('vote-indicator--value');
        }
      } else if (!room.revealed) {
        ind.textContent = '✓';
        ind.classList.add('vote-indicator--voted');
        ind.title = 'Voted';
      } else {
        ind.textContent = String(p.vote);
        ind.classList.add('vote-indicator--value');
      }

      li.append(avatar, nameEl, ind);
      els.participants.appendChild(li);
    }
  }

  function renderStats() {
    if (!room || !room.revealed) {
      els.stats.hidden = true;
      els.stats.classList.add('hidden');
      return;
    }
    const nums = [];
    for (const p of Object.values(room.participants || {})) {
      if (typeof p.vote === 'number' && Number.isFinite(p.vote)) {
        nums.push(p.vote);
      }
    }
    if (nums.length === 0) {
      els.stats.hidden = true;
      els.stats.classList.add('hidden');
      return;
    }
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    els.stats.hidden = false;
    els.stats.classList.remove('hidden');
    els.stats.textContent = `Average: ${avg.toFixed(1)}`;
  }

  function render() {
    if (!room) return;
    buildDeckOnce(room.deck || []);

    // Topic: don't overwrite while focused (§8.7)
    if (document.activeElement !== els.topic) {
      els.topic.value = room.topic || '';
    }

    // Reveal button state
    if (room.revealed) {
      els.revealBtn.disabled = true;
      els.revealBtn.textContent = 'Votes revealed';
    } else {
      els.revealBtn.disabled = false;
      els.revealBtn.textContent = 'Reveal votes';
    }

    // Selection from server state for this participant
    const pid = myParticipantId();
    const me = pid ? room.participants?.[pid] : null;
    markSelectedCard(me ? me.vote : null);

    renderParticipants();
    renderStats();
    updateJoinGate();
  }

  function applyState(next) {
    room = next;
    hasReceivedState = true;
    render();
  }

  // Copy invite link
  let copyResetTimer = null;
  els.copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // fallback
      const ta = document.createElement('textarea');
      ta.value = window.location.href;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    const prev = els.copyBtn.textContent;
    els.copyBtn.textContent = 'Copied!';
    clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      els.copyBtn.textContent = prev;
    }, 1500);
  });

  // Topic commit once on change (blur-after-edit), not per keystroke (§8.7)
  els.topic.addEventListener('change', async () => {
    const pid = myParticipantId();
    if (!pid) return;
    const topic = els.topic.value;
    await api(`/api/rooms/${encodeURIComponent(roomId)}/topic`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid, topic }),
    });
  });

  els.revealBtn.addEventListener('click', async () => {
    const pid = myParticipantId();
    if (!pid) return;
    await api(`/api/rooms/${encodeURIComponent(roomId)}/reveal`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid }),
    });
  });

  els.newRoundBtn.addEventListener('click', async () => {
    const pid = myParticipantId();
    if (!pid) return;
    await api(`/api/rooms/${encodeURIComponent(roomId)}/new-round`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid }),
    });
  });

  els.joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.joinError.textContent = '';
    const name = (els.joinName.value || '').trim();
    if (!name) {
      els.joinError.textContent = 'Enter your name first.';
      return;
    }
    const { res, data } = await api(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    if (res.status === 404) {
      showFatal();
      return;
    }
    if (!res.ok) {
      els.joinError.textContent = data?.error || 'Something went wrong.';
      return;
    }
    setRememberedName(name.slice(0, 40));
    setParticipantId(roomId, data.participantId);
    updateJoinGate();
    render();
  });

  function showFatal() {
    root.hidden = true;
    root.classList.add('hidden');
    if (fatal) {
      fatal.hidden = false;
      fatal.classList.remove('hidden');
    }
  }

  // Live stream via EventSource (§5, §8.7)
  const es = new EventSource(`/api/rooms/${encodeURIComponent(roomId)}/stream`);
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      applyState(data);
    } catch (err) {
      console.error('Bad stream payload', err);
    }
  };
  es.onerror = () => {
    // Fatal only if we never received state (§8.3)
    if (!hasReceivedState) {
      // Give EventSource a brief chance; if still no state after first error
      // cycle, treat as fatal on next paint if room never existed.
      // EventSource will retry; check via a one-shot GET to distinguish.
      if (!streamFailedBeforeState) {
        streamFailedBeforeState = true;
        fetch(`/api/rooms/${encodeURIComponent(roomId)}`)
          .then((r) => {
            if (r.status === 404 && !hasReceivedState) {
              es.close();
              showFatal();
            }
          })
          .catch(() => {
            /* keep trying */
          });
      }
    }
    // If we already had state, do nothing — transport recovers (§5.6)
  };

  updateJoinGate();
}

// ——— Boot: path decides landing vs room (§8.1) ———
function boot() {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (!path) {
    initLanding();
  } else {
    initRoom(decodeURIComponent(path));
  }
}

boot();
