(function () {
  'use strict';

  // --- LocalStorage Helpers ---
  function getStoredName() {
    return localStorage.getItem('poker_user_name') || '';
  }

  function setStoredName(name) {
    if (name) localStorage.setItem('poker_user_name', name);
  }

  function getParticipantId(roomId) {
    return localStorage.getItem('poker_participant_' + roomId) || null;
  }

  function setParticipantId(roomId, pid) {
    if (roomId && pid) localStorage.setItem('poker_participant_' + roomId, pid);
  }

  // --- Deterministic Color Generator for Avatars ---
  function nameToColor(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 65%, 45%)`;
  }

  // --- DOM Elements ---
  const landingView = document.getElementById('landing-view');
  const roomView = document.getElementById('room-view');
  const fatalErrorView = document.getElementById('fatal-error-view');
  const joinModal = document.getElementById('join-modal');

  // Landing Elements
  const createForm = document.getElementById('create-room-form');
  const createNameInput = document.getElementById('create-name-input');
  const createNameError = document.getElementById('create-name-error');
  const createGeneralError = document.getElementById('create-general-error');

  const joinForm = document.getElementById('join-room-form');
  const joinNameInput = document.getElementById('join-name-input');
  const joinNameError = document.getElementById('join-name-error');
  const joinCodeInput = document.getElementById('join-code-input');
  const joinCodeError = document.getElementById('join-code-error');
  const joinGeneralError = document.getElementById('join-general-error');

  // Room Elements
  const roomIdDisplay = document.getElementById('room-id-display');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const topicInput = document.getElementById('topic-input');
  const revealBtn = document.getElementById('reveal-btn');
  const newRoundBtn = document.getElementById('new-round-btn');
  const statsContainer = document.getElementById('stats-container');
  const statsAverageValue = document.getElementById('stats-average-value');
  const cardDeckContainer = document.getElementById('card-deck');
  const participantListContainer = document.getElementById('participant-list');

  // Modal Elements
  const modalJoinForm = document.getElementById('modal-join-form');
  const modalNameInput = document.getElementById('modal-name-input');
  const modalNameError = document.getElementById('modal-name-error');

  // --- State ---
  let currentRoomId = null;
  let currentRoomState = null;
  let hasReceivedInitialState = false;
  let eventSource = null;
  let hasRenderedDeck = false;

  // --- Router ---
  const pathname = window.location.pathname.replace(/^\/+|\/+$/g, '');

  if (!pathname) {
    // Root path -> Landing View
    showLandingView();
  } else {
    // Room path -> Room View
    currentRoomId = pathname;
    showRoomView(currentRoomId);
  }

  // --- Landing View Logic ---
  function showLandingView() {
    landingView.classList.remove('hidden');
    roomView.classList.add('hidden');
    fatalErrorView.classList.add('hidden');
    joinModal.classList.add('hidden');

    const savedName = getStoredName();
    createNameInput.value = savedName;
    joinNameInput.value = savedName;
  }

  // Create Form Handler
  createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    createNameError.classList.add('hidden');
    createGeneralError.classList.add('hidden');

    const name = createNameInput.value.trim();
    if (!name) {
      createNameError.textContent = 'Enter your name first.';
      createNameError.classList.remove('hidden');
      return;
    }

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await res.json();

      if (!res.ok) {
        createGeneralError.textContent = data.error || 'Failed to create room.';
        createGeneralError.classList.remove('hidden');
        return;
      }

      setStoredName(name);
      setParticipantId(data.roomId, data.participantId);
      window.location.href = '/' + data.roomId;
    } catch (err) {
      createGeneralError.textContent = 'Network error. Please try again.';
      createGeneralError.classList.remove('hidden');
    }
  });

  // Join Form Handler
  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    joinNameError.classList.add('hidden');
    joinCodeError.classList.add('hidden');
    joinGeneralError.classList.add('hidden');

    const name = joinNameInput.value.trim();
    const code = joinCodeInput.value.trim();
    let hasError = false;

    if (!name) {
      joinNameError.textContent = 'Enter your name first.';
      joinNameError.classList.remove('hidden');
      hasError = true;
    }

    if (!code) {
      joinCodeError.textContent = 'Enter a room code.';
      joinCodeError.classList.remove('hidden');
      hasError = true;
    }

    if (hasError) return;

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await res.json();

      if (res.status === 404) {
        joinGeneralError.textContent = 'Room not found.';
        joinGeneralError.classList.remove('hidden');
        return;
      }

      if (!res.ok) {
        joinGeneralError.textContent = data.error || 'Failed to join room.';
        joinGeneralError.classList.remove('hidden');
        return;
      }

      setStoredName(name);
      setParticipantId(code, data.participantId);
      window.location.href = '/' + code;
    } catch (err) {
      joinGeneralError.textContent = 'Network error. Please try again.';
      joinGeneralError.classList.remove('hidden');
    }
  });

  // --- Room View Logic ---
  function showRoomView(roomId) {
    landingView.classList.add('hidden');
    roomView.classList.remove('hidden');
    fatalErrorView.classList.add('hidden');

    roomIdDisplay.textContent = roomId;

    // Check Join Gate
    checkJoinGate(roomId);

    // Setup Copy Link
    copyLinkBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(window.location.href).then(() => {
        copyLinkBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyLinkBtn.textContent = 'Copy Invite Link';
        }, 1500);
      });
    });

    // Topic Input Commit Trigger (on change/blur with different value)
    topicInput.addEventListener('change', async () => {
      const pid = getParticipantId(roomId);
      if (!pid) return;

      const newTopic = topicInput.value;
      try {
        await fetch(`/api/rooms/${encodeURIComponent(roomId)}/topic`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ participantId: pid, topic: newTopic })
        });
      } catch (e) {}
    });

    // Reveal Button
    revealBtn.addEventListener('click', async () => {
      const pid = getParticipantId(roomId);
      if (!pid) return;

      try {
        await fetch(`/api/rooms/${encodeURIComponent(roomId)}/reveal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ participantId: pid })
        });
      } catch (e) {}
    });

    // New Round Button
    newRoundBtn.addEventListener('click', async () => {
      const pid = getParticipantId(roomId);
      if (!pid) return;

      try {
        await fetch(`/api/rooms/${encodeURIComponent(roomId)}/new-round`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ participantId: pid })
        });
      } catch (e) {}
    });

    // Connect SSE Stream
    connectStream(roomId);
  }

  function checkJoinGate(roomId) {
    const pid = getParticipantId(roomId);
    if (!pid) {
      joinModal.classList.remove('hidden');
      modalNameInput.value = getStoredName();
    } else {
      joinModal.classList.add('hidden');
    }
  }

  // Modal Join Form Handler
  modalJoinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    modalNameError.classList.add('hidden');

    const name = modalNameInput.value.trim();
    if (!name) {
      modalNameError.textContent = 'Enter your name first.';
      modalNameError.classList.remove('hidden');
      return;
    }

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(currentRoomId)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await res.json();

      if (!res.ok) {
        modalNameError.textContent = data.error || 'Failed to join room.';
        modalNameError.classList.remove('hidden');
        return;
      }

      setStoredName(name);
      setParticipantId(currentRoomId, data.participantId);
      joinModal.classList.add('hidden');

      // Re-render UI to update "(you)" badge and card selection
      if (currentRoomState) {
        renderRoomState(currentRoomState);
      }
    } catch (err) {
      modalNameError.textContent = 'Network error. Please try again.';
      modalNameError.classList.remove('hidden');
    }
  });

  // Connect SSE Stream
  function connectStream(roomId) {
    const streamUrl = `/api/rooms/${encodeURIComponent(roomId)}/stream`;
    eventSource = new EventSource(streamUrl);

    eventSource.onmessage = (event) => {
      try {
        const room = JSON.parse(event.data);
        hasReceivedInitialState = true;
        currentRoomState = room;
        renderRoomState(room);
      } catch (e) {
        console.error('Failed to parse SSE data:', e);
      }
    };

    eventSource.onerror = () => {
      if (!hasReceivedInitialState) {
        // Fatal error state: initial connect failed before receiving state
        eventSource.close();
        roomView.classList.add('hidden');
        joinModal.classList.add('hidden');
        fatalErrorView.classList.remove('hidden');
      }
      // If state received at least once, native EventSource auto-reconnects
    };
  }

  // Render Room State
  function renderRoomState(room) {
    const myParticipantId = getParticipantId(currentRoomId);

    // 1. Topic Input (only sync if not currently focused)
    if (document.activeElement !== topicInput) {
      topicInput.value = room.topic || '';
    }

    // 2. Reveal Controls State
    if (room.revealed) {
      revealBtn.disabled = true;
      revealBtn.textContent = 'Votes revealed';
    } else {
      revealBtn.disabled = false;
      revealBtn.textContent = 'Reveal Votes';
    }

    // 3. Card Deck
    if (!hasRenderedDeck && room.deck) {
      renderCardDeck(room.deck);
      hasRenderedDeck = true;
    }
    updateCardSelection(room, myParticipantId);

    // 4. Participant List
    renderParticipants(room.participants, myParticipantId, room.revealed);

    // 5. Stats Area
    renderStats(room);
  }

  function renderCardDeck(deck) {
    cardDeckContainer.innerHTML = '';
    deck.forEach((val) => {
      const cardEl = document.createElement('button');
      cardEl.className = 'poker-card';
      cardEl.dataset.value = JSON.stringify(val);

      if (val === '♠') {
        cardEl.innerHTML = '<span class="card-icon">♠</span>';
        cardEl.title = 'wildcard';
        cardEl.setAttribute('aria-label', 'wildcard');
      } else if (val === '?') {
        cardEl.innerHTML = '<span class="card-icon">?</span>';
        cardEl.title = 'need more info';
        cardEl.setAttribute('aria-label', 'need more info');
      } else {
        cardEl.textContent = val;
      }

      cardEl.addEventListener('click', () => {
        castVote(val);
      });

      cardDeckContainer.appendChild(cardEl);
    });
  }

  function updateCardSelection(room, myPid) {
    if (!myPid || !room.participants || !room.participants[myPid]) {
      // Remove selected from all
      Array.from(cardDeckContainer.children).forEach((c) => c.classList.remove('selected'));
      return;
    }

    const myVote = room.participants[myPid].vote;

    Array.from(cardDeckContainer.children).forEach((cardEl) => {
      const cardVal = JSON.parse(cardEl.dataset.value);
      if (myVote !== null && myVote !== undefined && isSameValue(myVote, cardVal)) {
        cardEl.classList.add('selected');
      } else {
        cardEl.classList.remove('selected');
      }
    });
  }

  function isSameValue(v1, v2) {
    if (v1 === v2) return true;
    return JSON.stringify(v1) === JSON.stringify(v2);
  }

  async function castVote(val) {
    const pid = getParticipantId(currentRoomId);
    if (!pid) {
      // Prompt join
      joinModal.classList.remove('hidden');
      return;
    }

    try {
      await fetch(`/api/rooms/${encodeURIComponent(currentRoomId)}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: pid, value: val })
      });
    } catch (e) {}
  }

  function renderParticipants(participantsMap, myPid, isRevealed) {
    participantListContainer.innerHTML = '';
    if (!participantsMap) return;

    Object.entries(participantsMap).forEach(([pid, participant]) => {
      const card = document.createElement('div');
      card.className = 'participant-card';

      const isMe = pid === myPid;
      const initialLetter = (participant.name || 'A').charAt(0).toUpperCase();
      const avatarBg = nameToColor(participant.name || 'A');

      // Info side
      const infoDiv = document.createElement('div');
      infoDiv.className = 'participant-info';

      const avatarEl = document.createElement('div');
      avatarEl.className = 'avatar';
      avatarEl.style.backgroundColor = avatarBg;
      avatarEl.textContent = initialLetter;

      const nameEl = document.createElement('div');
      nameEl.className = 'participant-name';
      nameEl.textContent = participant.name;
      if (isMe) {
        const youSpan = document.createElement('span');
        youSpan.className = 'you-tag';
        youSpan.textContent = '(you)';
        nameEl.appendChild(youSpan);
      }

      infoDiv.appendChild(avatarEl);
      infoDiv.appendChild(nameEl);

      // Vote status side
      const statusBadge = document.createElement('div');
      statusBadge.className = 'vote-status-badge';

      if (participant.vote === null || participant.vote === undefined) {
        if (isRevealed) {
          statusBadge.classList.add('revealed');
          statusBadge.textContent = '—'; // Em dash for unvoted when revealed
        } else {
          statusBadge.classList.add('empty'); // Empty space layout footprint
        }
      } else {
        if (isRevealed) {
          statusBadge.classList.add('revealed');
          statusBadge.textContent = participant.vote;
        } else {
          statusBadge.classList.add('voted');
          statusBadge.textContent = '✓'; // Checkmark for voted, hidden value
        }
      }

      card.appendChild(infoDiv);
      card.appendChild(statusBadge);
      participantListContainer.appendChild(card);
    });
  }

  function renderStats(room) {
    if (!room.revealed || !room.participants) {
      statsContainer.classList.add('hidden');
      return;
    }

    const numericVotes = [];
    Object.values(room.participants).forEach((p) => {
      if (p.vote !== null && p.vote !== undefined) {
        const val = p.vote;
        // Exclude special cards "♠" and "?" and booleans/objects
        if (val !== '♠' && val !== '?' && typeof val !== 'boolean') {
          const num = Number(val);
          if (!isNaN(num) && val !== '') {
            numericVotes.push(num);
          }
        }
      }
    });

    if (numericVotes.length === 0) {
      statsContainer.classList.add('hidden');
      return;
    }

    const sum = numericVotes.reduce((acc, curr) => acc + curr, 0);
    const avg = (sum / numericVotes.length).toFixed(1);

    statsAverageValue.textContent = avg;
    statsContainer.classList.remove('hidden');
  }
})();
