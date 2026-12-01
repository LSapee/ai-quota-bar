// Offscreen document script: loads gemini.google.com/usage in a hidden iframe
// so the content script (all_frames: true) can read the rendered quota values.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'OFFSCREEN_LOAD_GEMINI_USAGE') return false;

  const host = document.getElementById('frame-host');
  host.innerHTML = '';

  const iframe = document.createElement('iframe');
  iframe.src = msg.url || 'https://gemini.google.com/usage';
  iframe.style.width = '1024px';
  iframe.style.height = '800px';
  iframe.style.border = '0';
  host.appendChild(iframe);

  sendResponse({ ok: true });
  return false;
});
