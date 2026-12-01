globalThis.AIQuotaGeminiAPI = (() => {
  'use strict';

  const ORIGIN = 'https://gemini.google.com';
  const RPC_ID = 'qpEbW';
  const COMPUTE_ARGS = '[[[1,2]]]';
  const COMPUTE_ACTION = 2;
  const SHORT_WINDOW_MAX_MS = 6 * 60 * 60 * 1000;

  function toNumber(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function clampPct(value) {
    if (value == null || Number.isNaN(Number(value))) return null;
    return Math.max(0, Math.min(100, Math.round(Number(value))));
  }

  function readToken(html, key) {
    const match = new RegExp(`"${key}":"([^"]*)"`).exec(html);
    return match ? match[1] : null;
  }

  function accountPrefix(pathname) {
    const match = /^\/u\/\d+(?=\/|$)/.exec(pathname || '');
    return match ? match[0] : '';
  }

  async function fetchPageTokens(prefix) {
    const res = await fetch(`${ORIGIN}${prefix}/app`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow'
    });
    if (/^https:\/\/accounts\.google\.com\//.test(res.url)) throw new Error('signed_out');
    if (!res.ok) throw new Error(`page_http_${res.status}`);
    const html = await res.text();
    const at = readToken(html, 'SNlM0e');
    if (!at) throw new Error('no_xsrf_token');
    return { at, bl: readToken(html, 'cfb2h') || '', sid: readToken(html, 'FdrFJe') || '' };
  }

  function parseBatchResponse(text) {
    for (const line of String(text || '').split('\n')) {
      if (!line.startsWith('[')) continue;
      let chunk;
      try {
        chunk = JSON.parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(chunk)) continue;
      for (const env of chunk) {
        if (!Array.isArray(env) || env[0] !== 'wrb.fr' || env[1] !== RPC_ID) continue;
        if (typeof env[2] !== 'string') {
          const code = Array.isArray(env[5]) ? env[5][0] : 'unknown';
          throw new Error(`rpc_error_${code}`);
        }
        return JSON.parse(env[2]);
      }
    }
    throw new Error('no_rpc_payload');
  }

  function toResetMs(value) {
    if (!Array.isArray(value)) return null;
    const seconds = toNumber(value[0]);
    if (seconds == null || seconds <= 0) return null;
    return seconds * 1000 + Math.round((toNumber(value[1]) || 0) / 1e6);
  }

  function usedPct(row) {
    const remaining = toNumber(row[4]);
    const limit = toNumber(row[5]);
    if (remaining != null && limit != null && limit > 0) {
      return (limit - remaining) / limit * 100;
    }
    const pct = toNumber(row[2]);
    if (pct == null) return null;
    return pct > 0 && pct < 1 ? pct * 100 : pct;
  }

  function parseQuotaRows(payload, now = Date.now()) {
    const rows = Array.isArray(payload) && Array.isArray(payload[0]) ? payload[0] : [];
    const windows = rows
      .filter((row) => Array.isArray(row) && Array.isArray(row[0]) && toNumber(row[0][1]) === COMPUTE_ACTION)
      .map((row) => {
        const used = usedPct(row);
        return { remainingPct: used == null ? null : clampPct(100 - used), resetAt: toResetMs(row[3]) };
      })
      .filter((w) => w.remainingPct != null)
      .sort((a, b) => (a.resetAt ?? Infinity) - (b.resetAt ?? Infinity));

    const quota = { fiveHour: null, weekly: null };
    if (windows.length >= 2) {
      quota.fiveHour = windows[0];
      quota.weekly = windows[windows.length - 1];
    } else if (windows.length === 1) {
      const only = windows[0];
      const isWeekly = only.resetAt != null && only.resetAt - now > SHORT_WINDOW_MAX_MS;
      quota[isWeekly ? 'weekly' : 'fiveHour'] = only;
    }
    return quota;
  }

  async function fetchUsage(prefix = '') {
    const tokens = await fetchPageTokens(prefix);
    const query = new URLSearchParams({
      rpcids: RPC_ID,
      'source-path': '/app',
      bl: tokens.bl,
      'f.sid': tokens.sid,
      hl: 'en',
      _reqid: String(10000 + Math.floor(Math.random() * 90000)),
      rt: 'c'
    });
    const body = new URLSearchParams({
      'f.req': JSON.stringify([[[RPC_ID, COMPUTE_ARGS, null, 'generic']]]),
      at: tokens.at
    });
    const res = await fetch(`${ORIGIN}${prefix}/_/BardChatUi/data/batchexecute?${query}`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'x-same-domain': '1'
      },
      body
    });
    if (!res.ok) throw new Error(`usage_http_${res.status}`);
    const quota = parseQuotaRows(parseBatchResponse(await res.text()));
    if (!quota.fiveHour && !quota.weekly) throw new Error('no_quota_data');
    return quota;
  }

  return { accountPrefix, fetchUsage, parseBatchResponse, parseQuotaRows };
})();
