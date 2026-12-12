// Claude Provider (claude.ai)
// Usage fetching lives in shared/claude-api.js; lifecycle and sync in shared/provider-runtime.js.
(() => {
  'use strict';

  const UI = window.AIQuotaUI;

  window.AIQuotaProviderRuntime.start({
    provider: 'claude',
    usageUrl: 'https://claude.ai/settings/usage',
    findSidebar: () => document.querySelector('nav, aside'),
    findProfileTarget: (sidebar) => UI.findWideBottomButton(sidebar)
  });
})();
