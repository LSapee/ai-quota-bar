(() => {
  'use strict';

  const API = globalThis.AIQuotaProviderAPI;
  const ORIGIN = 'https://gemini.google.com';
  const USAGE_PAGE_PATH = '/usage';
  const QUERY_PATH = '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery';
  const FALLBACK_QUERY = {
    signature: '2/5lDNmBrHIZkSoin7wYb4bP/STTnKMgWgTsrorauoKeg=',
    variables: {
      includeUsageLimits: true,
      g1Request: { entrypoints: ['GEMINI_USAGE_SETTINGS_UPGRADE_BANNER'] },
      workspaceRequest: { recommendationsForSurfaceRequests: [] }
    }
  };
  const PRELOAD_SCRIPT = /<script\b[^>]*\bdata-bg3-relay-preload\b[^>]*>([\s\S]*?)<\/script>/gi;
  const SIGNATURE_REJECTED_STATUSES = [400, 404];
  const POOL_KEYS = { GXU_FIVE_HOURLY: 'fiveHour', GXU_WEEKLY: 'weekly' };
  let learnedQuery = null;

  function accountPrefix(pathname) {
    const match = /^\/u\/\d+(?=\/|$)/.exec(pathname || '');
    return match ? match[0] : '';
  }

  function parseUsageResponse(text) {
    let entries;
    try {
      entries = JSON.parse(String(text || '').trimStart().replace(/^\)\]\}'\s*/, ''));
    } catch {
      throw new Error('api_changed');
    }
    return parseUsageEntries(entries);
  }

  function parseStreamedEntries(text) {
    const trimmed = String(text || '').trim();
    try {
      return JSON.parse(trimmed);
    } catch {
      if (!trimmed.startsWith('[') || trimmed.endsWith(']')) throw new Error('api_changed');
    }
    try {
      return JSON.parse(`${trimmed}]`);
    } catch {
      throw new Error('api_changed');
    }
  }

  function parseUsageEntries(entries) {
    const quota = { fiveHour: null, weekly: null };
    for (const entry of Array.isArray(entries) ? entries : [entries]) {
      const viewer = entry?.data?.viewer;
      const pools = viewer?.if_can_see_usage_limits?.rpcs?.getUsageInfo?.pools ??
        viewer?.rpcs?.getUsageInfo?.pools;
      if (!Array.isArray(pools)) continue;
      for (const pool of pools) {
        const key = POOL_KEYS[pool?.poolType];
        if (!key) continue;
        const used = pool.percentageUsed;
        if (!Number.isFinite(used) || used < 0 || used > 1) continue;
        const resetAt = Date.parse(pool.gxu?.windowRefreshesAt);
        quota[key] = {
          remainingPct: 100 - Math.round(used * 100),
          resetAt: Number.isFinite(resetAt) ? resetAt : null
        };
      }
    }
    if (!quota.fiveHour && !quota.weekly) throw new Error('no_quota_data');
    return quota;
  }

  function readUsagePage(html) {
    let quota = null;
    let query = null;
    let sawUsageData = false;
    const streams = new Map();
    for (const match of String(html || '').matchAll(PRELOAD_SCRIPT)) {
      let payload;
      try {
        payload = JSON.parse(match[1]);
      } catch {
        continue;
      }
      for (const event of Array.isArray(payload?.events) ? payload.events : []) {
        if (event?.kind !== 'chunk' || typeof event.chunk !== 'string') continue;
        const id = String(event.id ?? '');
        streams.set(id, (streams.get(id) || '') + event.chunk);
      }
      for (const expected of Array.isArray(payload?.expected) ? payload.expected : []) {
        if (!query && typeof expected?.querySignature === 'string' && expected.querySignature) {
          query = { signature: expected.querySignature, variables: expected.variables || FALLBACK_QUERY.variables };
        }
      }
    }
    for (const text of streams.values()) {
      if (quota) break;
      try {
        quota = parseUsageEntries(parseStreamedEntries(text));
      } catch (err) {
        if (API.errorText(err) === 'no_quota_data') sawUsageData = true;
      }
    }
    return { quota, query, sawUsageData };
  }

  function assertSignedIn(res) {
    if (/^https:\/\/accounts\.google\.com\//.test(res.url || '')) throw new Error('signed_out');
  }

  async function fetchUsagePage(prefix) {
    const res = await API.request(`${ORIGIN}${prefix}${USAGE_PAGE_PATH}`, { Accept: 'text/html' });
    assertSignedIn(res);
    return readUsagePage(await res.text());
  }

  async function runQuery(prefix, query) {
    const url = new URL(`${ORIGIN}${prefix}${QUERY_PATH}`);
    url.searchParams.set('query_signature', query.signature);
    url.searchParams.set('variables', JSON.stringify(query.variables));
    let res;
    try {
      res = await API.request(url.href);
    } catch (err) {
      const status = /^http_(\d+)$/.exec(API.errorText(err));
      if (status && SIGNATURE_REJECTED_STATUSES.includes(Number(status[1]))) throw new Error('api_changed');
      throw err;
    }
    assertSignedIn(res);
    return parseUsageResponse(await res.text());
  }

  async function fetchUsage(context = {}) {
    const prefix = accountPrefix(context.pathname);
    if (learnedQuery) {
      try {
        return await runQuery(prefix, learnedQuery);
      } catch (err) {
        if (API.errorText(err) !== 'api_changed') throw err;
        learnedQuery = null;
      }
    }
    let page = null;
    try {
      page = await fetchUsagePage(prefix);
    } catch (err) {
      if (API.errorText(err) === 'signed_out') throw err;
    }
    if (page && page.query) learnedQuery = page.query;
    if (page && page.quota) return page.quota;
    if (page && page.sawUsageData) throw new Error('no_quota_data');
    return runQuery(prefix, learnedQuery || FALLBACK_QUERY);
  }

  API.register('gemini', { fetchUsage, parseUsageResponse, readUsagePage, accountPrefix });
})();
