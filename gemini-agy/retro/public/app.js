// Deterministic Avatar Color Hashing (§8.4, §11)
function getAvatarColor(name) {
  if (!name) return 'hsl(0, 0%, 50%)';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 65%, 45%)`;
}

// Global App State
let currentBoard = null;
let myParticipantId = null;
let hasReceivedInitialState = false;

document.addEventListener('DOMContentLoaded', () => {
  const pathname = window.location.pathname.replace(/\/$/, '');
  
  if (pathname === '' || pathname === '/index.html') {
    initLandingView();
  } else {
    const boardId = pathname.slice(1);
    initBoardView(boardId);
  }
});

// --- Landing View ---
function initLandingView() {
  document.getElementById('landingView').classList.remove('hidden');
  
  const savedName = localStorage.getItem('retro_user_name') || '';
  const createNameInput = document.getElementById('createName');
  const joinNameInput = document.getElementById('joinName');
  
  if (createNameInput) createNameInput.value = savedName;
  if (joinNameInput) joinNameInput.value = savedName;

  // Create Form Submit
  const createForm = document.getElementById('createForm');
  createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideErrors();

    const name = createNameInput.value;
    if (!name || typeof name !== 'string') {
      showError('createNameError', 'Enter your name first.');
      return;
    }

    try {
      const res = await fetch('/api/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });

      if (!res.ok) {
        showError('createGeneralError', 'Could not create board. Try again.');
        return;
      }

      const data = await res.json();
      localStorage.setItem(`board_${data.boardId}_participantId`, data.participantId);
      localStorage.setItem('retro_user_name', name.trim());
      
      // Full page load navigation (§8.2)
      window.location.href = `/${data.boardId}`;
    } catch (err) {
      showError('createGeneralError', 'Could not create board. Try again.');
    }
  });

  // Join Form Submit
  const joinForm = document.getElementById('joinForm');
  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideErrors();

    const name = joinNameInput.value;
    const code = document.getElementById('joinCode').value.trim();

    let hasError = false;
    if (!name || typeof name !== 'string') {
      showError('joinNameError', 'Enter your name first.');
      hasError = true;
    }
    if (!code) {
      showError('joinCodeError', 'Enter a board code.');
      hasError = true;
    }
    if (hasError) return;

    try {
      const res = await fetch(`/api/boards/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });

      if (res.status === 404) {
        showError('joinGeneralError', 'Board not found. Check the code and try again.');
        return;
      }

      if (!res.ok) {
        showError('joinGeneralError', 'Could not join board. Try again.');
        return;
      }

      const data = await res.json();
      localStorage.setItem(`board_${code}_participantId`, data.participantId);
      localStorage.setItem('retro_user_name', name.trim());

      // Full page load navigation (§8.2)
      window.location.href = `/${code}`;
    } catch (err) {
      showError('joinGeneralError', 'Could not join board. Try again.');
    }
  });
}

// --- Board View ---
function initBoardView(boardId) {
  document.getElementById('boardView').classList.remove('hidden');
  document.getElementById('boardCodeDisplay').textContent = boardId;

  myParticipantId = localStorage.getItem(`board_${boardId}_participantId`);

  // Check if join overlay is needed (§8.3)
  if (!myParticipantId) {
    showJoinModal(boardId);
  }

  // Setup Header Actions
  setupHeaderActions(boardId);

  // Setup Add Card Forms
  setupAddCardForms(boardId);

  // Open SSE Live Stream (§5, §8.6)
  connectStream(boardId);
}

function showJoinModal(boardId) {
  const modal = document.getElementById('joinModal');
  modal.classList.remove('hidden');
  
  const savedName = localStorage.getItem('retro_user_name') || '';
  const overlayNameInput = document.getElementById('overlayName');
  if (overlayNameInput) overlayNameInput.value = savedName;

  const overlayForm = document.getElementById('overlayJoinForm');
  overlayForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = overlayNameInput.value;
    if (!name || typeof name !== 'string') {
      showError('overlayNameError', 'Enter your name first.');
      return;
    }

    try {
      const res = await fetch(`/api/boards/${boardId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });

      if (!res.ok) {
        showError('overlayGeneralError', 'Could not join board. Try again.');
        return;
      }

      const data = await res.json();
      myParticipantId = data.participantId;
      localStorage.setItem(`board_${boardId}_participantId`, myParticipantId);
      localStorage.setItem('retro_user_name', name.trim());

      modal.classList.add('hidden');
      if (currentBoard) renderBoard(currentBoard);
    } catch (err) {
      showError('overlayGeneralError', 'Could not join board. Try again.');
    }
  });
}

function setupHeaderActions(boardId) {
  // Copy Link Button
  const copyBtn = document.getElementById('copyLinkBtn');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      const origText = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = origText;
      }, 1500);
    } catch (e) {
      // Fallback
    }
  });

  // Reveal Button
  const revealBtn = document.getElementById('revealBtn');
  revealBtn.addEventListener('click', async () => {
    if (!myParticipantId) {
      showJoinModal(boardId);
      return;
    }

    try {
      await fetch(`/api/boards/${boardId}/reveal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: myParticipantId })
      });
    } catch (e) {
      // Stream update will handle UI state
    }
  });
}

function setupAddCardForms(boardId) {
  const forms = document.querySelectorAll('.add-card-form');
  forms.forEach(form => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      if (!myParticipantId) {
        showJoinModal(boardId);
        return;
      }

      const columnId = form.getAttribute('data-column-id');
      const input = form.querySelector('.add-card-input');
      const text = input.value.trim();

      if (!text) return; // Do nothing if empty after trimming (§8.3)

      // Optimistic clear field immediately (§8.3)
      input.value = '';

      try {
        await fetch(`/api/boards/${boardId}/cards`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            participantId: myParticipantId,
            columnId,
            text
          })
        });
      } catch (e) {
        // Stream update handles rendering
      }
    });
  });
}

function connectStream(boardId) {
  const eventSource = new EventSource(`/api/boards/${boardId}/stream`);

  eventSource.onmessage = (event) => {
    try {
      const board = JSON.parse(event.data);
      hasReceivedInitialState = true;
      currentBoard = board;
      renderBoard(board);
    } catch (e) {
      console.error('Error parsing SSE data:', e);
    }
  };

  eventSource.onerror = () => {
    // Fatal error state (§8.3): if first attempt fails before state received
    if (!hasReceivedInitialState) {
      eventSource.close();
      document.getElementById('boardView').classList.add('hidden');
      document.getElementById('fatalErrorView').classList.remove('hidden');
    }
  };
}

function renderBoard(board) {
  // Update Reveal button state
  const revealBtn = document.getElementById('revealBtn');
  if (board.revealed) {
    revealBtn.disabled = true;
    revealBtn.textContent = 'Cards revealed';
  } else {
    revealBtn.disabled = false;
    revealBtn.textContent = 'Reveal cards';
  }

  // Render Participant Strip (§8.4)
  renderParticipantStrip(board.participants || {});

  // Render Cards per Column (§8.3)
  const columns = ['went-well', 'to-improve', 'action-items'];
  columns.forEach(colId => {
    const colCards = Object.values(board.cards || {})
      .filter(c => c.columnId === colId)
      .sort((a, b) => a.createdAt - b.createdAt); // Sorted by createdAt ascending (§8.3)

    // Update count label
    const countEl = document.getElementById(`count-${colId}`);
    if (countEl) {
      countEl.textContent = `${colCards.length} ${colCards.length === 1 ? 'card' : 'cards'}`;
    }

    const listEl = document.getElementById(`cards-${colId}`);
    if (listEl) {
      listEl.innerHTML = '';
      colCards.forEach(card => {
        const cardEl = createCardElement(card, board);
        listEl.appendChild(cardEl);
      });
    }
  });
}

function renderParticipantStrip(participants) {
  const strip = document.getElementById('participantStrip');
  if (!strip) return;
  strip.innerHTML = '';

  Object.entries(participants).forEach(([pId, participant]) => {
    const chip = document.createElement('div');
    chip.className = 'participant-chip';

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.style.backgroundColor = getAvatarColor(participant.name);
    avatar.textContent = (participant.name || '?').charAt(0).toUpperCase();

    const nameSpan = document.createElement('span');
    nameSpan.textContent = participant.name + (pId === myParticipantId ? ' (you)' : '');

    chip.appendChild(avatar);
    chip.appendChild(nameSpan);
    strip.appendChild(chip);
  });
}

function createCardElement(card, board) {
  const isMine = card.authorId === myParticipantId;
  const isRevealed = board.revealed || isMine;

  // Face-down placeholder (§8.3)
  if (!isRevealed) {
    const placeholder = document.createElement('div');
    placeholder.className = 'card-placeholder';
    placeholder.textContent = '🔒 Hidden until revealed';
    return placeholder;
  }

  // Real card rendering (§8.3)
  const cardDiv = document.createElement('div');
  cardDiv.className = 'retro-card';

  const textDiv = document.createElement('div');
  textDiv.className = 'card-text';
  textDiv.textContent = card.text;

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const authorName = board.participants[card.authorId]?.name || 'Unknown';
  const authorSpan = document.createElement('span');
  authorSpan.className = 'card-author';
  authorSpan.textContent = authorName + (isMine ? ' (you)' : '');
  footer.appendChild(authorSpan);

  // Delete control ONLY on cards authored by this viewer (§8.3)
  if (isMine) {
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'card-delete-btn';
    deleteBtn.innerHTML = '🗑️ Delete';
    deleteBtn.title = 'Delete card';
    deleteBtn.addEventListener('click', async () => {
      try {
        await fetch(`/api/boards/${board.id}/cards/${card.id}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ participantId: myParticipantId })
        });
      } catch (e) {
        // Stream will sync update
      }
    });
    footer.appendChild(deleteBtn);
  }

  cardDiv.appendChild(textDiv);
  cardDiv.appendChild(footer);
  return cardDiv;
}

// Error Helpers
function showError(elementId, message) {
  const el = document.getElementById(elementId);
  if (el) {
    el.textContent = message;
    el.classList.remove('hidden');
  }
}

function hideErrors() {
  const errors = document.querySelectorAll('.error-msg');
  errors.forEach(el => {
    el.textContent = '';
    el.classList.add('hidden');
  });
}
