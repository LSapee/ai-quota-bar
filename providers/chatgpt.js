// ChatGPT Provider (chatgpt.com)
// Usage fetching lives in shared/chatgpt-api.js; lifecycle and sync in shared/provider-runtime.js.
(() => {
  'use strict';

  const UI = window.AIQuotaUI;
  const PROFILE_SELECTORS = [
    '[data-testid="accounts-profile-button"]',
    '[data-testid="profile-button"]'
  ];

  function findProfileTarget(sidebar) {
    if (!sidebar) return null;
    for (const selector of PROFILE_SELECTORS) {
      const el = sidebar.querySelector(selector);
      if (el && UI.isFlex(el)) return el;
    }
    return UI.findWideBottomButton(sidebar);
  }

  window.AIQuotaProviderRuntime.start({
    provider: 'chatgpt',
    usageUrl: 'https://chatgpt.com/#settings/Usage',
    findSidebar: () => document.querySelector('nav[aria-label], nav, aside'),
    findProfileTarget
  });
})();
