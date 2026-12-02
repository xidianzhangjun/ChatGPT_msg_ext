(() => {
  'use strict';

  const ROOT_ID = 'cgpt-local-outline-root';
  const LABEL_CLASS = 'cgpt-local-message-label';
  const NAV_CLASS = 'cgpt-local-outline-nav';
  const LEGACY_TURN_SELECTOR = 'main article, [data-testid^="conversation-turn-"]';
  const MESSAGE_SELECTOR = '[data-user-message-bubble], [data-chatgpt-assistant-response]';
  let timer;
  let lastFingerprint = '';
  let timeRetryTimer;
  let timeRequestAttempts = 0;
  const timesById = new Map();

  // The MAIN-world bridge listens only to page state already loaded by ChatGPT.
  // It performs no fetch/XHR and sends only message IDs and create_time values
  // across the isolated-world boundary; message text stays in the DOM.
  window.addEventListener('cgpt-local-message-times', event => {
    const rows = Array.isArray(event.detail) ? event.detail : [];
    rows.forEach(row => {
      if (row && typeof row.id === 'string' && Number.isFinite(row.create_time)) {
        timesById.set(row.id, row.create_time);
      }
    });
    schedule();
  });

  function turns() {
    // New ChatGPT transcript: each virtualized item may contain both a user
    // message and an assistant response, so index the two message nodes apart.
    const transcriptRoots = [...document.querySelectorAll('[data-thread-find-target="conversation"]')];
    const transcript = transcriptRoots.find(root => root.getClientRects().length) || transcriptRoots[0];
    const modern = transcript ? [...transcript.querySelectorAll(MESSAGE_SELECTOR)] : [];
    if (modern.length) return modern;

    // Older ChatGPT layouts expose one message per article/test id.
    return [...new Set(document.querySelectorAll(LEGACY_TURN_SELECTOR))].filter(turn =>
      turn.querySelector('[data-message-author-role]') || turn.matches('[data-testid^="conversation-turn-"]'));
  }

  function roleOf(turn) {
    if (turn.matches('[data-user-message-bubble]')) return 'You';
    if (turn.matches('[data-chatgpt-assistant-response]')) return 'ChatGPT';
    const conversationRole = turn.querySelector('[data-conversation-role]')?.getAttribute('data-conversation-role');
    if (conversationRole) return conversationRole === 'assistant' ? 'ChatGPT' : conversationRole === 'user' ? 'You' : conversationRole;
    const role = turn.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role');
    if (role) return role === 'assistant' ? 'ChatGPT' : role === 'user' ? 'You' : role;
    const testid = turn.querySelector('[data-testid*="user"], [data-testid*="assistant"]')?.getAttribute('data-testid') || '';
    return testid.includes('user') ? 'You' : 'ChatGPT';
  }

  function textOf(turn) {
    const copy = turn.cloneNode(true);
    copy.querySelectorAll('button, nav, .' + LABEL_CLASS).forEach(node => node.remove());
    return (copy.innerText || copy.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function messageIdOf(turn) {
    const searchIds = turn.getAttribute('data-chatgpt-search-message-ids') ||
      turn.closest('[data-chatgpt-search-message-ids]')?.getAttribute('data-chatgpt-search-message-ids') ||
      turn.querySelector('[data-chatgpt-search-message-ids]')?.getAttribute('data-chatgpt-search-message-ids');
    if (searchIds) return searchIds.trim().split(/\s+/)[0] || null;
    const responseId = turn.querySelector('[data-response-body]')?.getAttribute('data-response-body');
    if (responseId) return responseId;
    if (turn.matches('[data-user-message-bubble]')) {
      const key = turn.closest('[data-turn-key]')?.getAttribute('data-turn-key');
      if (key) return key;
    }
    const roleNode = turn.querySelector('[data-message-id], [data-message-author-role]');
    const direct = roleNode?.getAttribute('data-message-id') || turn.getAttribute('data-message-id');
    if (direct) return direct;
    const testid = turn.getAttribute('data-testid') || '';
    const match = testid.match(/conversation-turn-(.+)/);
    return match?.[1] || null;
  }

  function formatTime(timestamp) {
    const value = Number(timestamp);
    const milliseconds = Math.abs(value) >= 1e12 ? value : value * 1000;
    const date = new Date(milliseconds);
    if (Number.isNaN(date.getTime())) return 'Timestamp unavailable';
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(date);
  }

  function timestampOf(turn) {
    const id = messageIdOf(turn);
    if (id && timesById.has(id)) return formatTime(timesById.get(id));
    const embedded = turn.querySelector('time[datetime]')?.dateTime;
    if (embedded && !Number.isNaN(Date.parse(embedded))) return formatTime(Date.parse(embedded) / 1000);
    const attr = turn.querySelector('[data-timestamp]')?.getAttribute('data-timestamp');
    if (attr && Number.isFinite(Number(attr))) return formatTime(Number(attr) > 1e12 ? Number(attr) / 1000 : Number(attr));
    return 'Timestamp unavailable';
  }

  function titleOf(turn, i) {
    const text = textOf(turn);
    return text ? text.slice(0, 100) + (text.length > 100 ? '…' : '') : `Message ${i + 1}`;
  }

  function ensurePanel() {
    let root = document.getElementById(ROOT_ID);
    if (root) return root;
    root = document.createElement('aside');
    root.id = ROOT_ID;
    root.innerHTML = '<details open><summary><span>Message outline</span><span class="cgpt-count"></span></summary><div class="cgpt-list" role="navigation" aria-label="Conversation message outline"></div></details>';
    document.documentElement.append(root);
    return root;
  }

  function update() {
    if (!location.pathname.includes('/c/')) {
      document.getElementById(ROOT_ID)?.remove();
      document.querySelectorAll('.' + LABEL_CLASS).forEach(node => node.remove());
      return;
    }
    const messages = turns();
    if (!messages.length) return;
    const root = ensurePanel();
    const list = root.querySelector('.cgpt-list');
    const wasOpen = root.querySelector('details').open;
    const frag = document.createDocumentFragment();
    messages.forEach((turn, i) => {
      if (!turn.id) turn.id = `cgpt-local-turn-${i + 1}`;
      const timestamp = timestampOf(turn);
      let label = turn.querySelector(':scope > .' + LABEL_CLASS);
      if (!label) {
        label = document.createElement('div');
        label.className = LABEL_CLASS;
        turn.prepend(label);
      }
      label.textContent = `${roleOf(turn)} · ${timestamp}`;
      const link = document.createElement('a');
      link.className = NAV_CLASS;
      link.href = `#${encodeURIComponent(turn.id)}`;
      link.title = `${roleOf(turn)} · ${timestamp} — ${titleOf(turn, i)}`;
      link.innerHTML = '<span class="cgpt-role"></span><span class="cgpt-title"></span><span class="cgpt-time"></span>';
      link.querySelector('.cgpt-role').textContent = roleOf(turn);
      link.querySelector('.cgpt-title').textContent = titleOf(turn, i);
      link.querySelector('.cgpt-time').textContent = timestamp;
      link.addEventListener('click', event => {
        event.preventDefault();
        turn.scrollIntoView({ behavior: 'smooth', block: 'start' });
        history.replaceState(null, '', `#${encodeURIComponent(turn.id)}`);
      });
      frag.append(link);
    });
    list.replaceChildren(frag);
    root.querySelector('.cgpt-count').textContent = `${messages.length} messages`;
    root.querySelector('details').open = wasOpen;
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(update, 200); }

  // Discover IDs from the DOM and ask the MAIN-world bridge to emit matching
  // timestamps already present in ChatGPT's in-memory conversation state.
  function requestVisibleTimes() {
    const ids = turns().map(messageIdOf).filter(Boolean);
    const fingerprint = ids.join('|');
    if (!ids.length) return;
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      timeRequestAttempts = 0;
      clearTimeout(timeRetryTimer);
      timeRetryTimer = null;
    }

    const missingIds = ids.filter(id => !timesById.has(id));
    if (!missingIds.length || timeRetryTimer || timeRequestAttempts >= 8) return;

    // The transcript DOM can render before the page's React message state is
    // ready. Retry a few times so an early empty scan does not permanently
    // leave every timestamp unavailable.
    timeRequestAttempts++;
    timeRetryTimer = setTimeout(() => {
      timeRetryTimer = null;
      requestVisibleTimes();
    }, 1000);
    window.dispatchEvent(new CustomEvent('cgpt-local-request-times', { detail: missingIds }));
  }

  const observer = new MutationObserver(records => {
    const relevant = records.some(record => {
      if (record.target.closest?.('#' + ROOT_ID + ', .' + LABEL_CLASS)) return false;
      const changed = [...record.addedNodes, ...record.removedNodes];
      return !changed.length || changed.some(node =>
        node.nodeType !== Node.ELEMENT_NODE ||
        (!node.matches?.('#' + ROOT_ID + ', .' + LABEL_CLASS) && !node.closest?.('#' + ROOT_ID + ', .' + LABEL_CLASS)));
    });
    if (relevant) { requestVisibleTimes(); schedule(); }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-message-id', 'data-testid', 'data-turn-key', 'data-virtualized-turn',
      'data-chatgpt-search-message-ids', 'data-chatgpt-assistant-response',
      'data-user-message-bubble'
    ]
  });
  window.addEventListener('popstate', () => { lastFingerprint = ''; requestVisibleTimes(); schedule(); });
  window.addEventListener('hashchange', schedule);
  requestVisibleTimes();
  update();
})();
