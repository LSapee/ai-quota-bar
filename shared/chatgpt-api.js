(() => {
  'use strict';

  const API = globalThis.AIQuotaProviderAPI;
  const ORIGIN = 'https://chatgpt.com';

  function parseResetAt(w) {
    if (w.reset_at != null) {
      const n = Number(w.reset_at);
      if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
      const ts = Date.parse(w.reset_at);
      return Number.isFinite(ts) ? ts : null;
    }
    if (w.reset_after_seconds != null) {
      const seconds = Number(w.reset_after_seconds);
      return Number.isFinite(seconds) ? Date.now() + seconds * 1000 : null;
    }
    return null;
  }

  function parseWindow(w) {
    if (!w || typeof w !== 'object') return null;
    let remainingPct = null;
    if (w.used_percent != null) remainingPct = API.clampPct(100 - Number(w.used_percent));
    else if (w.remaining_percent != null) remainingPct = API.clampPct(Number(w.remaining_percent));
    const resetAt = parseResetAt(w);
    if (remainingPct == null && resetAt == null) return null;
    return { remainingPct, resetAt };
  }

  function parseUsage(json) {
    if (!json || typeof json !== 'object') throw new Error('api_changed');
    const rl = json.rate_limit || json;
    return {
      fiveHour: parseWindow(rl.primary_window || rl.five_hour),
      weekly: parseWindow(rl.secondary_window || rl.weekly || rl.seven_day)
    };
  }

  async function fetchAccessToken() {
    const session = await API.fetchJson(`${ORIGIN}/api/auth/session`);
    if (!session || !session.accessToken) throw new Error('signed_out');
    return session.accessToken;
  }

  async function fetchUsage() {
    const token = await fetchAccessToken();
    return parseUsage(await API.fetchJson(`${ORIGIN}/backend-api/wham/usage`, {
      Authorization: `Bearer ${token}`
    }));
  }

  API.register('chatgpt', { fetchUsage, parseUsage });
})();
