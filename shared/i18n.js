globalThis.AIQuotaI18n = (() => {
  'use strict';

  const DEFAULT_LANGUAGE = 'ko';
  const LOCALES = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP' };

  const MESSAGES = {
    ko: {
      subtitle: '좌측 하단 프로필 옆 5시간 · 1주일 할당량',
      refresh: '새로고침',
      refreshAll: '전체 새로고침',
      language: '언어',
      displayMode: '표시 기준',
      remainingOption: '남은 양 (%)',
      usedOption: '사용량 (%)',
      reorder: '{name} 순서 변경',
      reorderHint: '드래그로 순서 변경 · 위/아래 방향키로 이동',
      sync: '동기화',
      usageLink: '사용량 ↗',
      fiveHour: '5시간',
      weekly: '1주일',
      saveFailed: '설정을 저장하지 못했습니다. 다시 시도해 주세요.',
      syncing: '{name} 동기화 중...',
      syncDone: '{name} 동기화 완료',
      syncFailed: '{name} 자동 동기화 실패{detail}',
      syncingAll: '전체 동기화 중...',
      syncAllDone: '동기화 요청 완료',
      aiqTitle: '터미널 조회 (aiq)',
      aiqConnected: '연결됨',
      aiqNotConnected: '연결 안 됨',
      aiqCopyInstall: '설치 명령 복사',
      aiqCopyUpdate: '업데이트 명령 복사',
      aiqCopied: '복사했습니다. {terminal}에 붙여넣어 실행한 뒤 이 창을 다시 열어 주세요.',
      aiqCopyFailed: '명령을 복사하지 못했습니다. 다시 시도해 주세요.',
      terminal: '터미널',
      countdown: '{time} 후',
      days: '{n}일',
      hours: '{n}시간',
      minutes: '{n}분',
      resetIn: '{time} 후 초기화',
      resetSoon: '곧 초기화됨',
      resetUnknown: '초기화 시간 정보 없음',
      resetPending: '초기화 미정',
      widgetLabel: 'AI 할당량 새로고침',
      remaining: '남은 양',
      used: '사용량',
      noInfo: '정보 없음',
      notSynced: '미동기화',
      tooltipFooter: '갱신: {time} · 클릭: 새로고침 / Shift+클릭: 사용량 페이지'
    },
    en: {
      subtitle: '5-hour · weekly quota next to your profile',
      refresh: 'Refresh',
      refreshAll: 'Refresh all',
      language: 'Language',
      displayMode: 'Show',
      remainingOption: 'Remaining (%)',
      usedOption: 'Used (%)',
      reorder: 'Reorder {name}',
      reorderHint: 'Drag to reorder · Up/Down arrow keys to move',
      sync: 'Sync',
      usageLink: 'Usage ↗',
      fiveHour: '5h',
      weekly: '1w',
      saveFailed: 'Could not save settings. Please try again.',
      syncing: 'Syncing {name}...',
      syncDone: '{name} synced',
      syncFailed: '{name} sync failed{detail}',
      syncingAll: 'Syncing all...',
      syncAllDone: 'Sync requests finished',
      aiqTitle: 'Terminal (aiq)',
      aiqConnected: 'Connected',
      aiqNotConnected: 'Not connected',
      aiqCopyInstall: 'Copy install command',
      aiqCopyUpdate: 'Copy update command',
      aiqCopied: 'Copied. Paste and run it in {terminal}, then reopen this popup.',
      aiqCopyFailed: 'Could not copy the command. Please try again.',
      terminal: 'Terminal',
      countdown: 'in {time}',
      days: '{n}d',
      hours: '{n}h',
      minutes: '{n}m',
      resetIn: 'resets in {time}',
      resetSoon: 'resets soon',
      resetUnknown: 'reset time unavailable',
      resetPending: 'Reset n/a',
      widgetLabel: 'Refresh AI quota',
      remaining: 'remaining',
      used: 'used',
      noInfo: 'no data',
      notSynced: 'not synced',
      tooltipFooter: 'Updated: {time} · Click: refresh / Shift+click: usage page'
    },
    ja: {
      subtitle: 'プロフィール横に5時間・1週間の利用枠を表示',
      refresh: '更新',
      refreshAll: 'すべて更新',
      language: '言語',
      displayMode: '表示基準',
      remainingOption: '残量 (%)',
      usedOption: '使用量 (%)',
      reorder: '{name}の順序を変更',
      reorderHint: 'ドラッグで並べ替え · 上下矢印キーで移動',
      sync: '同期',
      usageLink: '使用量 ↗',
      fiveHour: '5時間',
      weekly: '1週間',
      saveFailed: '設定を保存できませんでした。もう一度お試しください。',
      syncing: '{name}を同期中...',
      syncDone: '{name}の同期が完了しました',
      syncFailed: '{name}の自動同期に失敗しました{detail}',
      syncingAll: 'すべて同期中...',
      syncAllDone: '同期リクエストが完了しました',
      aiqTitle: 'ターミナル (aiq)',
      aiqConnected: '接続済み',
      aiqNotConnected: '未接続',
      aiqCopyInstall: 'インストールコマンドをコピー',
      aiqCopyUpdate: '更新コマンドをコピー',
      aiqCopied: 'コピーしました。{terminal}に貼り付けて実行し、この画面を開き直してください。',
      aiqCopyFailed: 'コマンドをコピーできませんでした。もう一度お試しください。',
      terminal: 'ターミナル',
      countdown: '{time} 後',
      days: '{n}日',
      hours: '{n}時間',
      minutes: '{n}分',
      resetIn: '{time}後にリセット',
      resetSoon: 'まもなくリセット',
      resetUnknown: 'リセット時刻の情報なし',
      resetPending: 'リセット未定',
      widgetLabel: 'AI利用枠を更新',
      remaining: '残量',
      used: '使用量',
      noInfo: '情報なし',
      notSynced: '未同期',
      tooltipFooter: '更新: {time} · クリック: 更新 / Shift+クリック: 使用量ページ'
    }
  };

  function normalize(language) {
    return Object.hasOwn(MESSAGES, language) ? language : DEFAULT_LANGUAGE;
  }

  function detect(browserLanguage) {
    const base = String(browserLanguage || '').toLowerCase().split(/[-_]/)[0];
    return Object.hasOwn(MESSAGES, base) ? base : 'en';
  }

  function locale(language) {
    return LOCALES[normalize(language)];
  }

  function t(language, key, params = {}) {
    return MESSAGES[normalize(language)][key].replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '');
  }

  return { DEFAULT_LANGUAGE, MESSAGES, normalize, detect, locale, t };
})();
