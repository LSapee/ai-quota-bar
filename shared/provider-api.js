globalThis.AIQuotaProviderAPI = (() => {
  'use strict';

  const registry = {};

  function clampPct(value) {
    if (value == null || value === '' || Number.isNaN(Number(value))) return null;
    return Math.max(0, Math.min(100, Math.round(Number(value))));
  }

  function errorText(err) {
    return String(err && err.message ? err.message : err);
  }

  function httpError(status) {
    if (status === 401 || status === 403) return new Error('signed_out');
    return new Error(`http_${status}`);
  }

  async function request(url, headers = {}) {
    const res = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      headers
    });
    if (!res.ok) throw httpError(res.status);
    return res;
  }

  async function fetchJson(url, headers = {}) {
    const res = await request(url, { Accept: 'application/json', ...headers });
    try {
      return await res.json();
    } catch {
      throw new Error('api_changed');
    }
  }

  function register(provider, api) {
    if (!api || typeof api.fetchUsage !== 'function') throw new Error('invalid_provider_api');
    registry[provider] = api;
    return api;
  }

  function get(provider) {
    const api = registry[provider];
    if (!api) throw new Error('invalid_provider');
    return api;
  }

  async function fetchUsage(provider, context = {}) {
    const quota = await get(provider).fetchUsage(context);
    if (!quota || (!quota.fiveHour && !quota.weekly)) throw new Error('no_quota_data');
    return { fiveHour: quota.fiveHour || null, weekly: quota.weekly || null };
  }

  return { clampPct, errorText, request, fetchJson, register, get, fetchUsage };
})();
