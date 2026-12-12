// Gemini Provider (gemini.google.com)
// 1) Usage fetching lives in shared/gemini-api.js; lifecycle and sync in shared/provider-runtime.js.
// 2) On /usage opened by the user: parses rendered quota as a passive fallback.
// 3) On main Gemini web UI: finds the bottom-left profile row used as the widget hover target.
(() => {
  'use strict';

  const PROVIDER = 'gemini';
  const GEMINI_PARSER_VERSION = 2;
  const USAGE_URL = 'https://gemini.google.com/usage';
  const SCRAPE_INTERVAL_MS = 500;
  const SCRAPE_MAX_ATTEMPTS = 24;
  const F = window.AIQuotaFormat;

  const isUsagePage = () => location.pathname.startsWith('/usage');

  // ---------------------------------------------------------------------------
  // Part 1: Parser for https://gemini.google.com/usage
  // ---------------------------------------------------------------------------
  function extractPctFromBlock(text, progressEl) {
    const percentages = [...(text || '').matchAll(/(?<![\d.+-])(\d+(?:\.\d+)?)\s*%/g)];
    if (percentages.length > 1) return null;
    let usedPct = percentages.length === 1 ? Number(percentages[0][1]) : null;
    if (usedPct == null && progressEl) {
      const value = progressEl.getAttribute('aria-valuenow') ?? progressEl.getAttribute('value');
      const min = Number(progressEl.getAttribute('aria-valuemin') ?? 0);
      const max = Number(progressEl.getAttribute('aria-valuemax') ??
        progressEl.getAttribute('max') ?? (progressEl.tagName === 'PROGRESS' ? 1 : 100));
      const current = value != null && value.trim() !== '' ? Number(value) : NaN;
      if (Number.isFinite(current) && Number.isFinite(min) && Number.isFinite(max) &&
          max > min && current >= min && current <= max) {
        usedPct = (current - min) / (max - min) * 100;
      }
    }
    if (!Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100) return null;

    return F.clampPct(100 - usedPct);
  }

  function parseGeminiResetTime(text) {
    const resetText = text.split(/\n/).filter((line) => /초기화|reset/i.test(line)).join(' ');
    if (!resetText) return null;
    const date = resetText.match(/(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일/);
    const clock = resetText.match(/(오전|오후)\s*(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분)?)/) ||
      resetText.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)?\b/i);
    if (!clock) return date ? null : F.parseResetTime(resetText);
    let hour;
    let minute;
    if (/오전|오후/.test(clock[1])) {
      hour = Number(clock[2]);
      minute = Number(clock[3] || clock[4] || 0);
      if (hour < 1 || hour > 12) return null;
      hour = hour % 12 + (clock[1] === '오후' ? 12 : 0);
    } else {
      hour = Number(clock[1]);
      minute = Number(clock[2]);
      if (clock[3]) {
        if (hour < 1 || hour > 12) return null;
        hour = hour % 12 + (clock[3].toUpperCase() === 'PM' ? 12 : 0);
      }
    }
    if (hour > 23 || minute > 59) return null;
    // Explicit duration clocks (e.g. "Resets in 1:20") are not wall-clock times.
    if (!date && /(?:in\s+\d+:|\d+:\d+\s*(?:후|남음|remaining|left))/i.test(resetText)) {
      return F.parseResetTime(resetText);
    }
    const now = new Date();
    const candidate = new Date(now.getTime());
    candidate.setHours(hour, minute, 0, 0);
    if (date) {
      const year = Number(date[1] || now.getFullYear());
      const month = Number(date[2]) - 1;
      const day = Number(date[3]);
      candidate.setFullYear(year, month, day);
      if (candidate.getMonth() !== month || candidate.getDate() !== day) return null;
      if (!date[1] && candidate < now) candidate.setFullYear(year + 1);
    } else if (candidate <= now) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  function parseGeminiUsageDOM() {
    if (!document.body) return null;
    const heading = /현재\s*사용량|현재\s*세션|5\s*시간(?!\s*(?:후|남음))(?:\s*(?:한도|사용량))?|current\s+(?:usage|session)|5[ -]hour(?:\s*(?:limit|usage))?|주간(?:\s*(?:한도|사용량))?|1주일|일주일|weekly(?:\s*(?:limit|usage))?|7[ -]day(?:\s*(?:limit|usage))?/gi;
    const weeklyHeading = /주간|주일|weekly|7[ -]day/i;
    const quota = { fiveHour: null, weekly: null };
    const excluded = '#ai-quota-bar-widget, script, style, noscript';
    const cleanText = (element) => {
      // Preserve rendered line breaks while excluding our own widget from collection.
      if (!element.querySelector(excluded)) return element.innerText || '';
      return Array.from(element.childNodes).map((node) => {
        if (node.nodeType === 3) return node.textContent;
        if (node.nodeType !== 1 || node.matches(excluded)) return '';
        return cleanText(node);
      }).join('\n');
    };
    const text = cleanText(document.body);
    const headings = [...text.matchAll(heading)];
    for (let i = 0; i < headings.length; i++) {
      const match = headings[i];
      const block = text.slice(match.index + match[0].length, headings[i + 1]?.index ?? text.length);
      const remainingPct = extractPctFromBlock(block, null);
      const key = weeklyHeading.test(match[0]) ? 'weekly' : 'fiveHour';
      if (remainingPct != null && !quota[key]) {
        quota[key] = { remainingPct, resetAt: parseGeminiResetTime(block) };
      }
    }
    return quota.fiveHour || quota.weekly ? { ...quota, parserVersion: GEMINI_PARSER_VERSION } : null;
  }

  // ---------------------------------------------------------------------------
  // Part 2: Sidebar Profile Row Anchor Finder for Gemini Web UI
  // Matches the user's screenshot:
  //   [Avatar] [사피 / Pro]  <-- INJECT HERE -->  [Settings Gear]
  // ---------------------------------------------------------------------------
  function findGeminiSidebar() {
    const selectors = [
      'bard-sidenav',
      'side-navigation-content',
      'mat-sidenav',
      'aside',
      'nav'
    ];
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (rect.left < 60 && rect.height > window.innerHeight * 0.6 && rect.width > 40 && rect.width < 460) {
          return { el: node, rect };
        }
      }
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function findGeminiProfileAnchor() {
    const sidebar = findGeminiSidebar();
    if (!sidebar) return null;

    // Collapsed mini rail (< 170px): let the shared fallback pick the hover target
    if (sidebar.rect.width < 170) return null;

    const root = sidebar.el;
    const bottomThreshold = window.innerHeight - 170;

    // Look for a settings gear button in the bottom region of the sidebar
    const buttons = Array.from(root.querySelectorAll('button, a, [role="button"]')).filter((el) => {
      if (!isElementVisible(el)) return false;
      const r = el.getBoundingClientRect();
      return r.top >= bottomThreshold && r.left < sidebar.rect.right;
    });

    let gearBtn = null;
    for (const btn of buttons) {
      const label = (btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.innerText || '').toLowerCase();
      const iconText = (btn.querySelector('mat-icon, .google-symbols, .material-symbols-outlined')?.textContent || '').trim().toLowerCase();
      if (
        iconText === 'settings' ||
        label.includes('설정') ||
        label.includes('settings')
      ) {
        // Prefer a compact icon-only gear button on the right side of the profile bar
        const r = btn.getBoundingClientRect();
        if (r.width <= 64 && r.height <= 64) {
          gearBtn = btn;
          break;
        }
      }
    }

    if (gearBtn) {
      // Walk up 1-3 levels to find the horizontal flex row containing both avatar/name and gearBtn
      let row = gearBtn.parentElement;
      for (let i = 0; i < 3 && row && row !== root; i++) {
        const r = row.getBoundingClientRect();
        const hasAvatarOrText =
          row.querySelector('img') ||
          (row.innerText && row.innerText.trim().length >= 1);
        if (r.width >= 160 && r.height >= 36 && r.height <= 96 && hasAvatarOrText) {
          // Ensure flex row alignment
          const cs = getComputedStyle(row);
          if (cs.display === 'flex' || cs.display === 'inline-flex') {
            return row;
          }
        }
        row = row.parentElement;
      }
    }

    // Fallback Strategy: Find an avatar <img> in the bottom 160px of the sidebar
    const imgs = Array.from(root.querySelectorAll('img')).filter((img) => {
      if (!isElementVisible(img)) return false;
      const r = img.getBoundingClientRect();
      return r.top >= bottomThreshold && r.width >= 24 && r.width <= 56 && r.height >= 24 && r.height <= 56;
    });

    for (const img of imgs) {
      let row = img.parentElement;
      for (let i = 0; i < 4 && row && row !== root; i++) {
        const r = row.getBoundingClientRect();
        const cs = getComputedStyle(row);
        if (
          r.width >= 160 &&
          r.height >= 36 &&
          r.height <= 96 &&
          (cs.display === 'flex' || cs.display === 'inline-flex')
        ) {
          return row;
        }
        row = row.parentElement;
      }
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Part 3: Lifecycle (shared runtime) and the /usage page fallback scraper
  // ---------------------------------------------------------------------------
  let scraperTimer = null;
  let scrapedThisVisit = false;
  let runtime = null;

  function stopUsagePageScraper() {
    if (scraperTimer) clearInterval(scraperTimer);
    scraperTimer = null;
  }

  function syncUsagePageScraper() {
    if (!isUsagePage()) {
      scrapedThisVisit = false;
      stopUsagePageScraper();
      return;
    }
    if (scrapedThisVisit || scraperTimer) return;
    let attempts = 0;
    const tryParse = () => {
      attempts++;
      const parsed = parseGeminiUsageDOM();
      if (parsed) {
        scrapedThisVisit = true;
        stopUsagePageScraper();
        runtime.saveQuota(parsed, 'usage_page').catch(() => {});
      } else if (attempts >= SCRAPE_MAX_ATTEMPTS) {
        stopUsagePageScraper();
      }
    };
    scraperTimer = setInterval(tryParse, SCRAPE_INTERVAL_MS);
    tryParse();
  }

  window.AIQuotaGeminiPage = { extractPctFromBlock, parseGeminiUsageDOM, parseGeminiResetTime };

  runtime = window.AIQuotaProviderRuntime.start({
    provider: PROVIDER,
    usageUrl: USAGE_URL,
    findSidebar: () => {
      const sidebar = findGeminiSidebar();
      return sidebar ? sidebar.el : null;
    },
    findProfileTarget: () => findGeminiProfileAnchor(),
    onPageChange: syncUsagePageScraper
  });
})();
