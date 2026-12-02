(() => {
  'use strict';
  const outgoing = 'cgpt-local-message-times';
  const diagnostic = 'cgpt-local-time-scan-status';
  const incoming = 'cgpt-local-request-times';

  function isMessageNode(value) {
    return value && typeof value === 'object' &&
      typeof value.id === 'string' &&
      value.create_time !== null && value.create_time !== '' &&
      Number.isFinite(Number(value.create_time));
  }

  function scan(targetIds) {
    const wanted = new Set(targetIds);
    const found = new Map();
    const matchingIds = new Set();

    function addTimestampTurns(entry) {
      const timestamps = Array.isArray(entry?.timestampTurns) ? entry.timestampTurns : [];
      const items = Array.isArray(entry?.turn?.items) ? entry.turn.items : [];
      const matchedItems = items.map((item, index) => {
        const ids = [...new Set([item?.messageId, item?.serverMessageId]
          .filter(id => typeof id === 'string' && wanted.has(id)))];
        ids.forEach(id => matchingIds.add(id));
        return { index, ids };
      }).filter(item => item.ids.length);

      const firstMatched = matchedItems[0] || null;
      const lastMatched = matchedItems[matchedItems.length - 1] || null;
      const userItem = matchedItems.find(item => item.index === 0) ||
        (firstMatched?.index === 0 || matchedItems.length > 1 ? firstMatched : null);
      const assistantItem = [...matchedItems].reverse().find(item => item.index === items.length - 1) ||
        (lastMatched && lastMatched.index > 0 ? lastMatched : matchedItems.length > 1 ? lastMatched : null);

      for (const timestamp of timestamps) {
        const time = Number(timestamp?.sentAtMs);
        if (!Number.isFinite(time)) continue;
        const item = timestamp.role === 'user' ? userItem :
          timestamp.role === 'assistant' ? assistantItem : null;
        if (!item) continue;
        for (const id of item.ids) found.set(id, { id, create_time: time });
      }
    }

    // The current virtualized layout exposes per-role timestamps directly on
    // each row entry. Pair them with the matching message IDs in turn.items.
    const virtualTurns = [...document.querySelectorAll('[data-virtualized-turn]')];
    if (virtualTurns.length) {
      const seenEntries = new WeakSet();
      let reactRoots = 0;
      let entries = 0;
      for (const el of virtualTurns) {
        for (const key of Object.keys(el)) {
          if (!key.startsWith('__reactFiber$')) continue;
          reactRoots++;
          let owner = el[key];
          for (let depth = 0; owner && depth < 8; depth++, owner = owner.return) {
            for (const propKey of ['memoizedProps', 'pendingProps']) {
              let entry;
              try { entry = owner[propKey]?.entry; } catch { continue; }
              if (!entry || typeof entry !== 'object' || seenEntries.has(entry)) continue;
              seenEntries.add(entry);
              entries++;
              addTimestampTurns(entry);
            }
          }
        }
      }
      return {
        rows: [...found.values()],
        diagnostics: {
          requestedCount: wanted.size,
          matchingIdCount: matchingIds.size,
          timestampCount: found.size,
          reactRootCount: reactRoots,
          entryCount: entries,
          inspectedCount: entries,
          scanLimitReached: false
        }
      };
    }

    const visited = new WeakSet();
    const queue = [];
    let reactRoots = 0;

    // Start at transcript turn fibers. Walking from body/root fibers first can
    // spend the whole budget in unrelated app state before reaching messages.
    const scanRoots = [...document.querySelectorAll('main article, [data-testid^="conversation-turn-"]')];
    scanRoots.forEach(el => {
      for (const key of Object.keys(el)) {
        if (key.startsWith('__reactFiber$') || key.startsWith('__reactProps$')) {
          reactRoots++;
          const fiber = el[key];
          queue.push(fiber);
          // Virtualized rows receive their conversation data as `entry` on
          // the owning row component. Seed that object directly instead of
          // queueing every parent's unrelated props and state.
          let owner = fiber;
          for (let depth = 0; owner && depth < 8; depth++, owner = owner.return) {
            for (const propKey of ['memoizedProps', 'pendingProps']) {
              try {
                const props = owner[propKey];
                const entry = props?.entry;
                if (entry && typeof entry === 'object' &&
                    !(entry instanceof Element) && !(entry instanceof Window) && !(entry instanceof Node)) queue.push(entry);
              } catch { /* Ignore inaccessible React internals. */ }
            }
          }
        }
      }
    });

    let inspected = 0;
    const maxInspected = 15000;
    const fiberKeys = ['memoizedProps', 'memoizedState', 'pendingProps', 'child', 'sibling'];
    while (queue.length && inspected < maxInspected && found.size < wanted.size) {
      const value = queue.pop();
      if (!value || typeof value !== 'object' || visited.has(value)) continue;
      visited.add(value);
      inspected++;
      if (typeof value.id === 'string' && wanted.has(value.id)) matchingIds.add(value.id);
      if (isMessageNode(value) && wanted.has(value.id)) {
        found.set(value.id, { id: value.id, create_time: Number(value.create_time) });
      }
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child === 'object') queue.push(child);
        continue;
      }
      // Follow React's structural links on fibers. For plain props/state data,
      // follow own object-valued fields too: newer layouts may nest the
      // conversation under fields such as `data` or `conversation`.
      const isFiber = Number.isInteger(value.tag) &&
        ('memoizedProps' in value || 'memoizedState' in value || 'return' in value);
      const keys = isFiber ? fiberKeys : Object.keys(value).slice(0, 200);
      for (const key of keys) {
        let child;
        try { child = value[key]; } catch { continue; }
        if (child && typeof child === 'object' &&
            !(child instanceof Element) && !(child instanceof Window) && !(child instanceof Node)) queue.push(child);
      }
      if (value instanceof Map) for (const child of value.values()) if (child && typeof child === 'object') queue.push(child);
      if (value instanceof Set) for (const child of value.values()) if (child && typeof child === 'object') queue.push(child);
      if (Object.prototype.hasOwnProperty.call(value, 'messages') && Array.isArray(value.messages)) {
        for (const item of value.messages) if (isMessageNode(item) && wanted.has(item.id)) found.set(item.id, { id: item.id, create_time: Number(item.create_time) });
      }
      if (Object.prototype.hasOwnProperty.call(value, 'mapping') && value.mapping && typeof value.mapping === 'object') {
        for (const item of Object.values(value.mapping)) {
          const message = item?.message;
          if (isMessageNode(message) && wanted.has(message.id)) found.set(message.id, { id: message.id, create_time: Number(message.create_time) });
        }
      }
      if (Object.prototype.hasOwnProperty.call(value, 'messages') && value.messages && !Array.isArray(value.messages) && typeof value.messages === 'object') {
        for (const item of Object.values(value.messages)) {
          const message = item?.message || item;
          if (isMessageNode(message) && wanted.has(message.id)) found.set(message.id, { id: message.id, create_time: Number(message.create_time) });
        }
      }
    }
    return {
      rows: [...found.values()],
      diagnostics: {
        requestedCount: wanted.size,
        matchingIdCount: matchingIds.size,
        timestampCount: found.size,
        reactRootCount: reactRoots,
        inspectedCount: inspected,
        scanLimitReached: inspected >= maxInspected
      }
    };
  }

  window.addEventListener(incoming, event => {
    const ids = Array.isArray(event.detail) ? event.detail.filter(id => typeof id === 'string') : [];
    if (!ids.length) return;
    const result = scan(ids);
    window.dispatchEvent(new CustomEvent(diagnostic, { detail: result.diagnostics }));
    if (result.rows.length) window.dispatchEvent(new CustomEvent(outgoing, { detail: result.rows }));
  });
})();
