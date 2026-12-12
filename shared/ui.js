// Shared inline 2-row quota widget UI
// Renders right next to the user's name (5h quota) and plan badge (1w quota):
//   [bar ----] 43% 1:20 후
//   [bar ----] 32% 72:30 후
window.AIQuotaUI = (() => {
  'use strict';

  const WIDGET_ID = 'ai-quota-bar-widget';
  const HOVER_REFRESH_COOLDOWN_MS = 5000;
  const F = window.AIQuotaFormat;
  const I18N = globalThis.AIQuotaI18n;

  function detectLightTheme(el) {
    let node = el || document.body;
    while (node && node !== document.documentElement) {
      const bg = getComputedStyle(node).backgroundColor;
      const m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m) {
        const alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
        if (alpha > 0.2) {
          const r = parseInt(m[1], 10);
          const g = parseInt(m[2], 10);
          const b = parseInt(m[3], 10);
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          return lum > 0.55;
        }
      }
      node = node.parentElement;
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  }

  function createRowEl(rowClass) {
    const row = document.createElement('div');
    row.className = `aqb-row ${rowClass}`;

    const track = document.createElement('span');
    track.className = 'aqb-track';

    const fill = document.createElement('span');
    fill.className = 'aqb-fill';
    track.appendChild(fill);

    const pct = document.createElement('span');
    pct.className = 'aqb-pct';
    pct.textContent = '--%';

    const time = document.createElement('span');
    time.className = 'aqb-time';
    time.textContent = '--:--';

    row.appendChild(track);
    row.appendChild(pct);
    row.appendChild(time);

    return { row, fill, pct, time };
  }

  function createWidget(options) {
    const { provider, usageUrl, onManualRefresh } = options;

    const root = document.createElement('div');
    root.id = WIDGET_ID;
    root.className = `aqb-root aqb-provider-${provider}`;
    root.setAttribute('role', 'button');
    root.setAttribute('tabindex', '0');

    const row5h = createRowEl('aqb-row-5h');
    const row1w = createRowEl('aqb-row-1w');

    root.appendChild(row5h.row);
    root.appendChild(row1w.row);

    const tooltip = document.createElement('div');
    tooltip.className = 'aqb-tooltip';
    root.appendChild(tooltip);

    let refreshInFlight = false;
    let lastRefreshAt = -Infinity;

    const runRefresh = () => {
      if (refreshInFlight || typeof onManualRefresh !== 'function') return;
      refreshInFlight = true;
      lastRefreshAt = Date.now();
      root.classList.add('aqb-loading');
      Promise.resolve()
        .then(() => onManualRefresh())
        .catch(() => {})
        .finally(() => {
          refreshInFlight = false;
          root.classList.remove('aqb-loading');
        });
    };

    root.__aqbHoverRefresh = () => {
      if (Date.now() - lastRefreshAt < HOVER_REFRESH_COOLDOWN_MS) return;
      runRefresh();
    };

    const handleTrigger = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey && usageUrl) {
        window.open(usageUrl, '_blank', 'noopener');
        return;
      }
      runRefresh();
    };

    root.addEventListener('click', handleTrigger);
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') handleTrigger(e);
    });

    function updateRow(parts, windowData, displayMode, language) {
      const displayPct = F.getDisplayPct(windowData, displayMode);
      const remainingPct = F.getDisplayPct(windowData, 'remaining');
      const tier = F.getBarTier(remainingPct);

      parts.fill.className = `aqb-fill aqb-tier-${tier}`;
      parts.fill.style.width = displayPct != null ? `${displayPct}%` : '0%';
      parts.pct.textContent = displayPct != null ? `${displayPct}%` : '--%';
      parts.time.textContent = windowData && windowData.resetAt
        ? F.formatResetCountdown(windowData.resetAt, language)
        : (displayPct != null ? I18N.t(language, 'resetPending') : '--:--');
    }

    function render(quotaData, settings) {
      const displayMode = (settings && settings.displayMode) || 'remaining';
      const language = I18N.normalize(settings && settings.language);
      const data = quotaData;

      root.lang = language;
      root.setAttribute('aria-label', I18N.t(language, 'widgetLabel'));

      const isLight = detectLightTheme(root.parentElement);
      root.classList.toggle('aqb-light', isLight);

      const fiveHour = data && data.fiveHour ? data.fiveHour : null;
      const weekly = data && data.weekly ? data.weekly : null;

      updateRow(row5h, fiveHour, displayMode, language);
      updateRow(row1w, weekly, displayMode, language);

      const modeLabel = I18N.t(language, displayMode === 'used' ? 'used' : 'remaining');
      const p5 = F.getDisplayPct(fiveHour, displayMode);
      const p7 = F.getDisplayPct(weekly, displayMode);
      const t5 = fiveHour && fiveHour.resetAt ? F.formatResetLong(fiveHour.resetAt, language) : I18N.t(language, 'noInfo');
      const t7 = weekly && weekly.resetAt ? F.formatResetLong(weekly.resetAt, language) : I18N.t(language, 'noInfo');

      const updatedStr = data && data.updatedAt
        ? new Date(data.updatedAt).toLocaleTimeString(I18N.locale(language), { hour: '2-digit', minute: '2-digit' })
        : I18N.t(language, 'notSynced');

      tooltip.textContent =
        `${I18N.t(language, 'fiveHour')} ${modeLabel}: ${p5 != null ? p5 + '%' : '--'} (${t5})\n` +
        `${I18N.t(language, 'weekly')} ${modeLabel}: ${p7 != null ? p7 + '%' : '--'} (${t7})\n` +
        I18N.t(language, 'tooltipFooter', { time: updatedStr });
    }

    return { root, render };
  }

  const HOVER_HIDE_DELAY_MS = 180;
  const HOVER_GAP_PX = 6;
  const HOVER_PAD_PX = 4;
  const FALLBACK_HOT_HEIGHT_PX = 76;
  const PROFILE_BOTTOM_ZONE_PX = 100;
  const MIN_TARGET_SIZE_PX = 24;
  const MIN_EXPANDED_SIDEBAR_PX = 160;
  const WIDE_BUTTON_BOTTOM_ZONE_PX = 140;
  const WIDE_BUTTON_MIN_WIDTH_PX = 150;
  let hoverTarget = null;
  let hoverSidebar = null;
  let hoverListening = false;
  let hoverRaf = 0;
  let hoverHideTimer = null;
  let hoverRefreshTimer = null;
  let lastPointer = null;

  function resolveSidebar(sidebarEl) {
    if (sidebarEl && sidebarEl.isConnected) return sidebarEl;
    return document.querySelector('nav, aside');
  }

  function findBottomProfileTarget(sidebarEl) {
    const sidebar = resolveSidebar(sidebarEl);
    if (!sidebar) return null;
    const minBottom = window.innerHeight - PROFILE_BOTTOM_ZONE_PX;
    let best = null;
    let bestRect = null;
    sidebar.querySelectorAll('button, a, [role="button"]').forEach((el) => {
      if (el.id === WIDGET_ID || el.closest(`#${WIDGET_ID}`)) return;
      const r = el.getBoundingClientRect();
      if (r.width < MIN_TARGET_SIZE_PX || r.height < MIN_TARGET_SIZE_PX) return;
      if (r.bottom < minBottom || r.bottom > window.innerHeight + 1) return;
      const lower = !bestRect || r.bottom > bestRect.bottom + 2;
      const sameRowWider = bestRect && Math.abs(r.bottom - bestRect.bottom) <= 2 && r.width > bestRect.width;
      if (lower || sameRowWider) {
        best = el;
        bestRect = r;
      }
    });
    return best;
  }

  function getHotRect() {
    if (hoverTarget && hoverTarget.isConnected) {
      const r = hoverTarget.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }
    const sidebar = resolveSidebar(hoverSidebar);
    const right = sidebar ? Math.max(sidebar.getBoundingClientRect().right, 56) : 200;
    return {
      left: 0,
      right,
      top: window.innerHeight - FALLBACK_HOT_HEIGHT_PX,
      bottom: window.innerHeight
    };
  }

  function isInside(rect, x, y) {
    return x >= rect.left - HOVER_PAD_PX && x <= rect.right + HOVER_PAD_PX &&
      y >= rect.top - HOVER_PAD_PX && y <= rect.bottom + HOVER_PAD_PX;
  }

  function setRevealed(widgetEl, revealed) {
    if (revealed) {
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      if (!widgetEl.classList.contains('aqb-revealed')) {
        const hot = getHotRect();
        widgetEl.style.left = `${Math.max(8, hot.left)}px`;
        widgetEl.style.bottom = `${Math.max(8, window.innerHeight - hot.top + HOVER_GAP_PX)}px`;
        widgetEl.classList.add('aqb-revealed');
      }
      if (typeof widgetEl.__aqbHoverRefresh === 'function') widgetEl.__aqbHoverRefresh();
      if (!hoverRefreshTimer) {
        hoverRefreshTimer = setTimeout(() => {
          hoverRefreshTimer = null;
          evaluateHover();
        }, HOVER_REFRESH_COOLDOWN_MS);
      }
      return;
    }
    if (hoverRefreshTimer) {
      clearTimeout(hoverRefreshTimer);
      hoverRefreshTimer = null;
    }
    if (!widgetEl.classList.contains('aqb-revealed') || hoverHideTimer) return;
    hoverHideTimer = setTimeout(() => {
      hoverHideTimer = null;
      widgetEl.classList.remove('aqb-revealed');
    }, HOVER_HIDE_DELAY_MS);
  }

  function evaluateHover() {
    hoverRaf = 0;
    const widgetEl = document.getElementById(WIDGET_ID);
    if (!widgetEl || !widgetEl.classList.contains('aqb-hover-reveal')) return;
    if (!lastPointer) {
      setRevealed(widgetEl, false);
      return;
    }
    const { x, y } = lastPointer;
    const hot = getHotRect();
    let inside = isInside(hot, x, y);
    if (!inside && widgetEl.classList.contains('aqb-revealed')) {
      const w = widgetEl.getBoundingClientRect();
      const bridge = {
        left: Math.min(w.left, hot.left),
        right: Math.max(w.right, hot.right),
        top: Math.min(w.top, hot.top),
        bottom: Math.max(w.bottom, hot.bottom)
      };
      inside = isInside(w, x, y) || (x >= w.left && x <= w.right && isInside(bridge, x, y));
    }
    setRevealed(widgetEl, inside || widgetEl.matches(':focus-visible'));
  }

  function scheduleHoverEvaluation() {
    if (!hoverRaf) hoverRaf = requestAnimationFrame(evaluateHover);
  }

  function ensureHoverListeners() {
    if (hoverListening) return;
    hoverListening = true;
    document.addEventListener('pointermove', (e) => {
      lastPointer = { x: e.clientX, y: e.clientY };
      scheduleHoverEvaluation();
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => {
      lastPointer = null;
      scheduleHoverEvaluation();
    });
    window.addEventListener('blur', () => {
      lastPointer = null;
      scheduleHoverEvaluation();
    });
  }

  function isFlex(el) {
    const display = getComputedStyle(el).display;
    return display === 'flex' || display === 'inline-flex';
  }

  function findWideBottomButton(sidebarEl) {
    if (!sidebarEl || sidebarEl.getBoundingClientRect().width < MIN_EXPANDED_SIDEBAR_PX) return null;
    const minTop = window.innerHeight - WIDE_BUTTON_BOTTOM_ZONE_PX;
    const buttons = Array.from(sidebarEl.querySelectorAll('button, [role="button"]')).filter((btn) => {
      const r = btn.getBoundingClientRect();
      return r.width >= WIDE_BUTTON_MIN_WIDTH_PX && r.height >= 36 && r.height <= 88 && r.top >= minTop;
    });
    const last = buttons[buttons.length - 1];
    return last && isFlex(last) ? last : null;
  }

  function mountWidget(widgetEl, targetEl, options) {
    hoverSidebar = (options && options.sidebar) || null;
    hoverTarget = targetEl || findBottomProfileTarget(hoverSidebar);
    widgetEl.classList.remove('aqb-inline');
    widgetEl.classList.add('aqb-floating-dock', 'aqb-hover-reveal');
    if (widgetEl.parentElement !== document.body) {
      document.body.appendChild(widgetEl);
    }
    ensureHoverListeners();
    scheduleHoverEvaluation();
    return 'floating';
  }

  return {
    WIDGET_ID,
    createWidget,
    isFlex,
    findWideBottomButton,
    mountWidget
  };
})();
