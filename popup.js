chrome.tabs.query({ active: true, lastFocusedWindow: true }, tabs => {
  const tab = tabs[0];
  const status = document.getElementById('status');
  const dot = document.querySelector('.dot');
  if (tab?.url && /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(tab.url)) {
    status.textContent = /\/c\//.test(tab.url) ? 'Enabled on this ChatGPT conversation' : 'Ready. Open a conversation to get started.';
    dot.style.background = '#10a37f';
  } else {
    status.textContent = 'Open a ChatGPT conversation to use the outline.';
  }
});
