(() => {
  'use strict';

  const API = globalThis.AIQuotaProviderAPI;
  const ORIGIN = 'https://claude.ai';
  let cachedOrgId = null;

  function parseWindow(w) {
    if (!w || w.utilization == null) return null;
    const remainingPct = API.clampPct(100 - Number(w.utilization));
    if (remainingPct == null) return null;
    const resetAt = w.resets_at ? Date.parse(w.resets_at) : NaN;
    return { remainingPct, resetAt: Number.isFinite(resetAt) ? resetAt : null };
  }

  function parseUsage(json) {
    if (!json || typeof json !== 'object') throw new Error('api_changed');
    return { fiveHour: parseWindow(json.five_hour), weekly: parseWindow(json.seven_day) };
  }

  async function fetchOrgId() {
    if (cachedOrgId) return cachedOrgId;
    const list = await API.fetchJson(`${ORIGIN}/api/organizations`);
    if (!Array.isArray(list)) throw new Error('api_changed');
    if (list.length === 0) throw new Error('no_org_found');
    const chatOrg = list.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) || list[0];
    const id = chatOrg && (chatOrg.uuid || chatOrg.id);
    if (!id) throw new Error('api_changed');
    cachedOrgId = id;
    return cachedOrgId;
  }

  async function fetchUsage() {
    const orgId = await fetchOrgId();
    try {
      return parseUsage(await API.fetchJson(`${ORIGIN}/api/organizations/${encodeURIComponent(orgId)}/usage`));
    } catch (err) {
      cachedOrgId = null;
      throw err;
    }
  }

  API.register('claude', { fetchUsage, parseUsage });
})();
