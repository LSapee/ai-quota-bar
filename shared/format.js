// Shared formatting, parsing, and quota math helpers
window.AIQuotaFormat = (() => {
  'use strict';

  const I18N = globalThis.AIQuotaI18n;

  function clampPct(value) {
    if (value == null || Number.isNaN(Number(value))) return null;
    return Math.max(0, Math.min(100, Math.round(Number(value))));
  }

  /**
   * Formats milliseconds until reset into the compact "H:MM 후" format of the selected language.
   * Examples:
   *   1h 20m -> "1:20 후"
   *   72h 30m -> "72:30 후"
   *   0h 5m -> "0:05 후"
   */
  function formatResetCountdown(resetAtMs, language) {
    if (!resetAtMs || Number.isNaN(Number(resetAtMs))) return '--:--';
    const diffMs = Number(resetAtMs) - Date.now();
    if (diffMs <= 0) return I18N.t(language, 'countdown', { time: '0:00' });
    const totalMinutes = Math.ceil(diffMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return I18N.t(language, 'countdown', { time: `${hours}:${String(mins).padStart(2, '0')}` });
  }

  function formatResetLong(resetAtMs, language) {
    if (!resetAtMs || Number.isNaN(Number(resetAtMs))) return I18N.t(language, 'resetUnknown');
    const diffMs = Number(resetAtMs) - Date.now();
    if (diffMs <= 0) return I18N.t(language, 'resetSoon');
    const totalMinutes = Math.ceil(diffMs / 60000);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const mins = totalMinutes % 60;
    const parts = [];
    if (days > 0) parts.push(I18N.t(language, 'days', { n: days }));
    if (hours > 0) parts.push(I18N.t(language, 'hours', { n: hours }));
    if (mins > 0 || parts.length === 0) parts.push(I18N.t(language, 'minutes', { n: mins }));
    return I18N.t(language, 'resetIn', { time: parts.join(' ') });
  }

  /**
   * Computes display percentage based on displayMode ('remaining' | 'used').
   * Stored values use `remainingPct` (0-100).
   */
  function getDisplayPct(windowObj, displayMode) {
    if (!windowObj) return null;
    let remaining = clampPct(windowObj.remainingPct);
    if (remaining == null && windowObj.usedPct != null) {
      remaining = clampPct(100 - Number(windowObj.usedPct));
    }
    if (remaining == null) return null;
    if (displayMode === 'used') {
      return clampPct(100 - remaining);
    }
    return remaining;
  }

  /**
   * Returns severity color tier based on remaining percentage.
   */
  function getBarTier(remainingPct) {
    if (remainingPct == null) return 'unknown';
    if (remainingPct <= 20) return 'low';
    if (remainingPct <= 50) return 'mid';
    return 'high';
  }

  /**
   * Parses Korean or English relative duration text into a future epoch timestamp.
   * Supports:
   *   "1시간 20분 후", "3일 2시간 후", "45분 후", "72:30 후"
   *   "in 1 hr 20 min", "in 3 days 2 hours", "Resets in 2h 15m"
   */
  function parseRelativeTimeToEpoch(text) {
    if (!text) return null;
    const s = String(text).replace(/\s+/g, ' ').trim();

    // Compact H:MM format (e.g., "1:20 후" or "72:30")
    const compactMatch = s.match(/(\d{1,3})\s*:\s*(\d{2})\s*(?:후|left|remaining)?/i);
    if (compactMatch && !/(?:오전|오후|AM|PM)/i.test(s)) {
      const h = parseInt(compactMatch[1], 10);
      const m = parseInt(compactMatch[2], 10);
      if (m < 60) {
        return Date.now() + (h * 60 + m) * 60000;
      }
    }

    let days = 0;
    let hours = 0;
    let minutes = 0;
    let matched = false;

    const koDay = s.match(/(\d+)\s*일/);
    const koHour = s.match(/(\d+)\s*시간/);
    const koMin = s.match(/(\d+)\s*분/);
    if (koDay || koHour || koMin) {
      days = koDay ? parseInt(koDay[1], 10) : 0;
      hours = koHour ? parseInt(koHour[1], 10) : 0;
      minutes = koMin ? parseInt(koMin[1], 10) : 0;
      matched = true;
    }

    if (!matched) {
      const enDay = s.match(/(\d+)\s*(?:days?|d)\b/i);
      const enHour = s.match(/(\d+)\s*(?:hours?|hrs?|h)\b/i);
      const enMin = s.match(/(\d+)\s*(?:minutes?|mins?|m)\b/i);
      if (enDay || enHour || enMin) {
        days = enDay ? parseInt(enDay[1], 10) : 0;
        hours = enHour ? parseInt(enHour[1], 10) : 0;
        minutes = enMin ? parseInt(enMin[1], 10) : 0;
        matched = true;
      }
    }

    if (matched) {
      const totalMs = ((days * 24 + hours) * 60 + minutes) * 60000;
      if (totalMs > 0) return Date.now() + totalMs;
    }

    return null;
  }

  /**
   * Parses absolute time or weekday+time in Korean/English (e.g., "오후 5:30", "월요일 오후 2:00", "Mon 5:30 PM", "5:30 PM").
   */
  function parseAbsoluteTimeToEpoch(text) {
    if (!text) return null;
    const s = String(text).replace(/\s+/g, ' ').trim();
    const now = new Date();

    // ISO date string
    const iso = s.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/);
    if (iso) {
      const ts = Date.parse(iso[0]);
      if (!Number.isNaN(ts)) return ts;
    }

    // Weekday detection
    const koDays = { '일': 0, '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6 };
    const enDays = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    let targetDow = null;

    const koDowMatch = s.match(/([일월화수목금토])요일/);
    if (koDowMatch) {
      targetDow = koDays[koDowMatch[1]];
    } else {
      const enDowMatch = s.match(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/i);
      if (enDowMatch) {
        targetDow = enDays[enDowMatch[1].toLowerCase()];
      }
    }

    // Clock time detection: Korean "오전/오후 H:MM" or "H시 M분", English "H:MM AM/PM"
    let hour = null;
    let minute = 0;

    const koClock = s.match(/(오전|오후)\s*(\d{1,2})\s*(?::|시)\s*(\d{1,2})?/);
    if (koClock) {
      const meridiem = koClock[1];
      hour = parseInt(koClock[2], 10);
      minute = koClock[3] ? parseInt(koClock[3], 10) : 0;
      if (meridiem === '오후' && hour < 12) hour += 12;
      if (meridiem === '오전' && hour === 12) hour = 0;
    }

    if (hour == null) {
      const enClock = s.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i);
      if (enClock) {
        hour = parseInt(enClock[1], 10);
        minute = enClock[2] ? parseInt(enClock[2], 10) : 0;
        const mer = enClock[3].toUpperCase();
        if (mer === 'PM' && hour < 12) hour += 12;
        if (mer === 'AM' && hour === 12) hour = 0;
      }
    }

    if (hour == null) {
      const m24 = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
      if (m24) {
        hour = parseInt(m24[1], 10);
        minute = parseInt(m24[2], 10);
      }
    }

    if (hour == null) return null;

    const candidate = new Date(now.getTime());
    candidate.setSeconds(0, 0);
    candidate.setHours(hour, minute, 0, 0);

    if (targetDow != null) {
      let deltaDays = (targetDow - now.getDay() + 7) % 7;
      if (deltaDays === 0 && candidate.getTime() <= now.getTime()) {
        deltaDays = 7;
      }
      candidate.setDate(candidate.getDate() + deltaDays);
    } else if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }

    return candidate.getTime();
  }

  function parseResetTime(text) {
    return parseRelativeTimeToEpoch(text) || parseAbsoluteTimeToEpoch(text);
  }

  return {
    clampPct,
    formatResetCountdown,
    formatResetLong,
    getDisplayPct,
    getBarTier,
    parseResetTime
  };
})();
