/**
 * Browser half of the calendar bundle.
 *
 * Two entry points over one shared `CalendarApp` core:
 *  1. a "Calendar" entry in the left sidebar's global panel list
 *     (`sidebar.panellist`), a pinable navigation row addressing the
 *     `calendar` main panel;
 *  2. the Calendar page itself, the occupant of the root-scoped `main` slot
 *     under the key `calendar` — an Apple Calendar style month view: a
 *     6×7 grid with day numbers (today in a filled accent circle), colored
 *     event chips, automation-task chips with clock marks, an optional
 *     per-day token-usage heat dot, and a selected-day panel beside the grid
 *     (below it on narrow viewports) listing the day's events, upcoming
 *     automation occurrences, delivered execution records, and usage totals.
 *
 * Manual events are edited in a modal dialog (title, notes, all-day, start/end,
 * eight colors); automation tasks are read-only on the grid — selecting one
 * opens a task card with pause/resume, run now, delete, and one-click
 * navigation to the Automation tasks page. Everything talks to the Host half
 * through the same operations the `calendar` agent tool runs (`/api/calendar`).
 *
 * The page follows the host management-page conventions: theme tokens only
 * (event swatches and the usage dot are artwork-owned), clamp() insets, hover
 * affordances under `@media (hover: hover)`, a 16px floor for text fields
 * under `@media (pointer: coarse)`, and bottom-sheet dialogs under 640px.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-calendar',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useMemo, useRef, useCallback } = React;

    const NS = 'calendar';
    const PANEL_ID = 'calendar';
    const API = `${window.location.origin}/api/calendar`;
    const DAY_MS = 86_400_000;
    const HOUR_MS = 3_600_000;
    const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];

    let runtimeCtx = null;

    //#region locale
    const en = {
      'menu.label': 'Calendar',
      'header.today': 'Today',
      'header.newEvent': 'New event',
      'header.showUsage': 'Daily token usage',
      'header.showSchedules': 'Automation tasks',
      'header.prev': 'Previous month',
      'header.next': 'Next month',
      'month.january': 'January', 'month.february': 'February', 'month.march': 'March',
      'month.april': 'April', 'month.may': 'May', 'month.june': 'June',
      'month.july': 'July', 'month.august': 'August', 'month.september': 'September',
      'month.october': 'October', 'month.november': 'November', 'month.december': 'December',
      'weekday.sun': 'Sun', 'weekday.mon': 'Mon', 'weekday.tue': 'Tue', 'weekday.wed': 'Wed',
      'weekday.thu': 'Thu', 'weekday.fri': 'Fri', 'weekday.sat': 'Sat',
      'grid.more': '+{n} more',
      'grid.collapsed': 'recurring (collapsed)',
      'day.events': 'Events',
      'day.schedule': 'Automation tasks',
      'day.upcoming': 'Upcoming',
      'day.executed': 'Executed',
      'day.empty': 'Nothing scheduled for this day.',
      'day.allDay': 'All day',
      'usage.title': 'Token usage',
      'usage.unavailable': 'Token usage is unavailable: the session services are not mounted.',
      'usage.in': 'Input', 'usage.out': 'Output', 'usage.cacheRead': 'Cache read',
      'usage.cacheWrite': 'Cache write', 'usage.messages': 'Messages', 'usage.total': 'Total',
      'event.newTitle': 'New event',
      'event.editTitle': 'Edit event',
      'event.fieldTitle': 'Title',
      'event.fieldNotes': 'Notes',
      'event.fieldAllDay': 'All day',
      'event.fieldStart': 'Starts',
      'event.fieldEnd': 'Ends',
      'event.fieldColor': 'Color',
      'event.save': 'Save',
      'event.cancel': 'Cancel',
      'event.delete': 'Delete',
      'event.deleteConfirm': 'Delete this event?',
      'event.errorTitle': 'Enter a title (1-200 characters).',
      'event.errorTime': 'The end must be after the start.',
      'task.pause': 'Pause',
      'task.resume': 'Resume',
      'task.runNow': 'Run now',
      'task.delete': 'Delete',
      'task.deleteConfirm': 'Delete this task?',
      'task.openPage': 'Open in Automation tasks',
      'task.status.active': 'Active', 'task.status.paused': 'Paused', 'task.status.ended': 'Ended',
      'task.kind.at': 'One-shot', 'task.kind.after': 'Delayed', 'task.kind.every': 'Every interval',
      'task.kind.daily': 'Daily', 'task.kind.weekly': 'Weekly', 'task.kind.cron': 'Cron',
      'task.kind.rrule': 'Recurrence rule',
      'task.target.session': 'Existing session', 'task.target.new_once': 'New session (once)',
      'task.target.new': 'New session',
      'task.detail': 'Task details',
      'task.next': 'Next occurrence',
      'loading': 'Loading…',
      'error.load': 'Could not load the calendar data.',
      'error.retry': 'Retry',
      'error.action': 'The action failed.',
    };
    const zh = {
      'menu.label': '行事曆',
      'header.today': '今天',
      'header.newEvent': '新增行程',
      'header.showUsage': '每日 token 用量',
      'header.showSchedules': '自動化任務',
      'header.prev': '上一個月',
      'header.next': '下一個月',
      'month.january': '一月', 'month.february': '二月', 'month.march': '三月',
      'month.april': '四月', 'month.may': '五月', 'month.june': '六月',
      'month.july': '七月', 'month.august': '八月', 'month.september': '九月',
      'month.october': '十月', 'month.november': '十一月', 'month.december': '十二月',
      'weekday.sun': '日', 'weekday.mon': '一', 'weekday.tue': '二', 'weekday.wed': '三',
      'weekday.thu': '四', 'weekday.fri': '五', 'weekday.sat': '六',
      'grid.more': '+{n} 更多',
      'grid.collapsed': '重複行程（已摺疊）',
      'day.events': '行程',
      'day.schedule': '自動化任務',
      'day.upcoming': '即將執行',
      'day.executed': '已執行',
      'day.empty': '这一天没有任何安排。',
      'day.allDay': '全天',
      'usage.title': 'Token 用量',
      'usage.unavailable': 'Token 用量無法使用：session 服務未挂载。',
      'usage.in': '輸入', 'usage.out': '輸出', 'usage.cacheRead': '快取讀取',
      'usage.cacheWrite': '快取寫入', 'usage.messages': '訊息數', 'usage.total': '總計',
      'event.newTitle': '新增行程',
      'event.editTitle': '編輯行程',
      'event.fieldTitle': '標題',
      'event.fieldNotes': '備註',
      'event.fieldAllDay': '全天',
      'event.fieldStart': '開始',
      'event.fieldEnd': '結束',
      'event.fieldColor': '顏色',
      'event.save': '儲存',
      'event.cancel': '取消',
      'event.delete': '刪除',
      'event.deleteConfirm': '刪除這個行程？',
      'event.errorTitle': '請輸入標題（1-200 字元）。',
      'event.errorTime': '結束時間必須晚於開始時間。',
      'task.pause': '暫停',
      'task.resume': '恢復',
      'task.runNow': '立即執行',
      'task.delete': '刪除',
      'task.deleteConfirm': '確認刪除這個任務？',
      'task.openPage': '在自動化任務頁中開啟',
      'task.status.active': '啟用中', 'task.status.paused': '已暫停', 'task.status.ended': '已結束',
      'task.kind.at': '單次', 'task.kind.after': '延後', 'task.kind.every': '固定間隔',
      'task.kind.daily': '每天', 'task.kind.weekly': '每週', 'task.kind.cron': 'Cron',
      'task.kind.rrule': '重複規則',
      'task.target.session': '現有 session', 'task.target.new_once': '新 session（單次）',
      'task.target.new': '新 session',
      'task.detail': '任務詳細資料',
      'task.next': '下次執行',
      'loading': '載入中…',
      'error.load': '無法載入行事曆資料。',
      'error.retry': '重試',
      'error.action': '操作失敗。',
    };
    //#endregion

    //#region helpers
    const pad2 = (n) => String(n).padStart(2, '0');

    function dateKeyOf(date) {
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }

    function fmtClock(epoch) {
      const d = new Date(epoch);
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    function fmtTokens(n) {
      const value = Number(n) || 0;
      if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
      if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
      return String(value);
    }

    function usageTotal(day) {
      if (!day) return 0;
      return (day.inputTokens || 0) + (day.outputTokens || 0) + (day.cacheReadTokens || 0) + (day.cacheWriteTokens || 0);
    }

    function toDateInputValue(epoch) {
      const d = new Date(epoch);
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }

    function toTimeInputValue(epoch) {
      const d = new Date(epoch);
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    function fromInputs(dateText, timeText, allDay) {
      const [y, m, d] = String(dateText).split('-').map(Number);
      if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return NaN;
      if (allDay) return new Date(y, m - 1, d).getTime();
      const [hh, mm] = String(timeText || '00:00').split(':').map(Number);
      return new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 0, Number.isFinite(mm) ? mm : 0).getTime();
    }
    //#endregion

    //#region icons
    function Svg({ size, children, viewBox }) {
      return h('svg', {
        width: size, height: size, viewBox: viewBox || '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      }, children);
    }
    const IconCalendarNav = ({ size }) => h(Svg, { size },
      h('rect', { x: 3, y: 5, width: 18, height: 16, rx: 3 }),
      h('path', { d: 'M3 10h18M8 3v4M16 3v4' }),
      h('rect', { x: 7, y: 13.5, width: 3, height: 3, rx: 0.8, fill: 'currentColor', stroke: 'none' }));
    const IconChevronLeft = ({ size }) => h(Svg, { size }, h('path', { d: 'M14.5 6 9 12l5.5 6' }));
    const IconChevronRight = ({ size }) => h(Svg, { size }, h('path', { d: 'M9.5 6 15 12l-5.5 6' }));
    const IconPlus = ({ size }) => h(Svg, { size }, h('path', { d: 'M12 5v14M5 12h14' }));
    const IconClock = ({ size }) => h(Svg, { size }, h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M12 7.5V12l3 2' }));
    const IconCheck = ({ size }) => h(Svg, { size }, h('path', { d: 'm5 12.5 4.5 4.5L19 7.5' }));
    const IconPause = ({ size }) => h(Svg, { size }, h('path', { d: 'M9 5.5v13M15 5.5v13' }));
    const IconPlay = ({ size }) => h(Svg, { size }, h('path', { d: 'M8 5.5v13l10-6.5z' }));
    const IconBolt = ({ size }) => h(Svg, { size }, h('path', { d: 'M13 2 5 13.5h6L11 22l8-11.5h-6z' }));
    const IconTrash = ({ size }) => h(Svg, { size }, h('path', { d: 'M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v5M14 11v5' }));
    const IconExternal = ({ size }) => h(Svg, { size }, h('path', { d: 'M14 4h6v6M20 4 11 13M19 14v5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19V7a1.5 1.5 0 0 1 1.5-1.5H10' }));
    const IconClose = ({ size }) => h(Svg, { size }, h('path', { d: 'm6 6 12 12M18 6 6 18' }));
    //#endregion

    //#region styles
    const CSS = `
.dshcal-page { height: 100%; overflow-y: auto; box-sizing: border-box; }
.dshcal-app { width: min(100%, 1100px); box-sizing: border-box; margin: 0 auto; padding: 14px 18px 28px; --dshcal-accent: #e5484d; }
.dshcal-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.dshcal-title { font-size: 20px; font-weight: 650; color: var(--dsw-alias-label-primary); min-width: 168px; }
.dshcal-navbtns { display: flex; gap: 2px; }
.dshcal-iconbtn { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; padding: 0; }
.dshcal-todaybtn { height: 30px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer; }
.dshcal-newbtn { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 12px; border: none; border-radius: 8px; background: var(--dshcal-accent); color: #fff; font-size: 13px; cursor: pointer; }
.dshcal-headtools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.dshcal-toggle { display: inline-flex; align-items: center; gap: 7px; border: none; background: transparent; padding: 4px 2px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dshcal-switch { position: relative; width: 32px; height: 18px; border-radius: 999px; background: var(--dsw-alias-state-idle-primary); transition: background 120ms ease; flex: none; }
.dshcal-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 120ms ease; box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
.dshcal-toggle[aria-checked='true'] .dshcal-switch { background: var(--dshcal-accent); }
.dshcal-toggle[aria-checked='true'] .dshcal-switch::after { transform: translateX(14px); }
.dshcal-errorbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; padding: 8px 12px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 10px; font-size: 13px; color: var(--dsw-alias-state-error-primary); }
.dshcal-errorbar button { margin-left: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; padding: 3px 10px; cursor: pointer; }
.dshcal-weekrow { display: grid; grid-template-columns: repeat(7, 1fr); margin-bottom: 4px; }
.dshcal-weekday { font-size: 11px; color: var(--dsw-alias-label-tertiary); text-align: center; padding: 4px 0; }
.dshcal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; overflow: hidden; background: var(--dsw-alias-bg-layer-1); }
.dshcal-cell { position: relative; min-width: 0; min-height: 106px; box-sizing: border-box; border-right: 1px solid var(--dsw-alias-border-l1); border-bottom: 1px solid var(--dsw-alias-border-l1); padding: 6px 6px 4px; cursor: pointer; display: flex; flex-direction: column; gap: 3px; }
.dshcal-cell:nth-child(7n) { border-right: none; }
.dshcal-cell:nth-last-child(-n+7) { border-bottom: none; }
.dshcal-cell--other { background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 45%, transparent); }
.dshcal-cell--other .dshcal-daynum { color: var(--dsw-alias-label-tertiary); }
.dshcal-cell--selected { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; border-radius: 4px; }
.dshcal-dayrow { display: flex; align-items: center; }
.dshcal-daynum { font-size: 12px; color: var(--dsw-alias-label-secondary); width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; flex: none; }
.dshcal-cell--today .dshcal-daynum { background: var(--dshcal-accent); color: #fff; font-weight: 650; }
.dshcal-usedot { margin-left: auto; width: 7px; height: 7px; border-radius: 50%; background: var(--dshcal-accent); flex: none; }
.dshcal-chip { font-size: 11.5px; line-height: 1.55; padding: 1px 6px; border-radius: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-primary); border-left: 3px solid transparent; cursor: pointer; text-align: left; border-top: none; border-right: none; border-bottom: none; background: transparent; width: 100%; box-sizing: border-box; font-family: inherit; }
.dshcal-chip--red { border-left-color: #e5484d; background: color-mix(in srgb, #e5484d 14%, transparent); }
.dshcal-chip--orange { border-left-color: #f76b15; background: color-mix(in srgb, #f76b15 14%, transparent); }
.dshcal-chip--yellow { border-left-color: #d1a11e; background: color-mix(in srgb, #d1a11e 16%, transparent); }
.dshcal-chip--green { border-left-color: #30a46c; background: color-mix(in srgb, #30a46c 14%, transparent); }
.dshcal-chip--teal { border-left-color: #00a2c7; background: color-mix(in srgb, #00a2c7 14%, transparent); }
.dshcal-chip--blue { border-left-color: #3e63dd; background: color-mix(in srgb, #3e63dd 14%, transparent); }
.dshcal-chip--purple { border-left-color: #8e4ec6; background: color-mix(in srgb, #8e4ec6 14%, transparent); }
.dshcal-chip--pink { border-left-color: #d6409f; background: color-mix(in srgb, #d6409f 14%, transparent); }
.dshcal-chip--task { border-left-color: var(--dshcal-accent); background: color-mix(in srgb, var(--dshcal-accent) 11%, transparent); display: flex; align-items: center; gap: 4px; }
.dshcal-chip--executed { border-left-style: dashed; opacity: 0.72; }
.dshcal-chip--collapsed { opacity: 0.6; font-style: italic; cursor: default; }
.dshcal-chip-time { opacity: 0.75; flex: none; }
.dshcal-more { font-size: 11px; color: var(--dsw-alias-label-tertiary); padding: 0 6px; cursor: pointer; border: none; background: transparent; text-align: left; font-family: inherit; }
.dshcal-body { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 14px; margin-top: 14px; align-items: start; }
@media (max-width: 960px) { .dshcal-body { grid-template-columns: 1fr; } }
.dshcal-panel { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 12px 14px; box-sizing: border-box; }
.dshcal-panel-title { font-size: 14.5px; font-weight: 650; color: var(--dsw-alias-label-primary); margin-bottom: 6px; }
.dshcal-section { margin-top: 12px; }
.dshcal-section-head { font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-tertiary); margin-bottom: 4px; display: flex; align-items: center; gap: 5px; }
.dshcal-empty { font-size: 12.5px; color: var(--dsw-alias-label-tertiary); padding: 6px 0; }
.dshcal-eventrow { display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box; padding: 6px 6px; border: none; border-radius: 8px; background: transparent; cursor: pointer; text-align: left; font-family: inherit; }
.dshcal-eventdot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.dshcal-eventdot--red { background: #e5484d; } .dshcal-eventdot--orange { background: #f76b15; }
.dshcal-eventdot--yellow { background: #d1a11e; } .dshcal-eventdot--green { background: #30a46c; }
.dshcal-eventdot--teal { background: #00a2c7; } .dshcal-eventdot--blue { background: #3e63dd; }
.dshcal-eventdot--purple { background: #8e4ec6; } .dshcal-eventdot--pink { background: #d6409f; }
.dshcal-eventtime { font-size: 11.5px; color: var(--dsw-alias-label-secondary); min-width: 92px; flex: none; }
.dshcal-eventtitle { font-size: 13px; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshcal-taskrow { display: flex; align-items: center; gap: 7px; width: 100%; box-sizing: border-box; padding: 5px 6px; border: none; border-radius: 8px; background: transparent; cursor: pointer; text-align: left; font-family: inherit; color: var(--dsw-alias-label-primary); }
.dshcal-taskrow svg { color: var(--dshcal-accent); flex: none; }
.dshcal-taskrow--executed svg { color: var(--dsw-alias-label-tertiary); }
.dshcal-taskrow-time { font-size: 11.5px; color: var(--dsw-alias-label-secondary); min-width: 46px; flex: none; }
.dshcal-taskrow-title { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshcal-taskcard { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-2); padding: 10px 12px; margin-top: 8px; }
.dshcal-taskcard-head { display: flex; align-items: center; gap: 8px; }
.dshcal-taskcard-title { font-size: 13.5px; font-weight: 600; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshcal-badge { font-size: 10.5px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); flex: none; }
.dshcal-badge--active { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.dshcal-badge--paused { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.dshcal-badge--ended { color: var(--dsw-alias-label-tertiary); }
.dshcal-taskcard-meta { font-size: 11.5px; color: var(--dsw-alias-label-secondary); margin-top: 6px; line-height: 1.6; }
.dshcal-taskactions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.dshcal-actionbtn { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 4px 10px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); cursor: pointer; font-family: inherit; }
.dshcal-actionbtn--danger { color: var(--dsw-alias-state-error-primary); }
.dshcal-usagerow { display: flex; justify-content: space-between; font-size: 12px; color: var(--dsw-alias-label-secondary); padding: 2px 0; }
.dshcal-usagerow strong { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dshcal-overlay { position: fixed; inset: 0; background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.42)); display: flex; align-items: center; justify-content: center; z-index: 1200; }
.dshcal-dialog { width: min(92vw, 440px); max-height: 86vh; overflow-y: auto; box-sizing: border-box; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; padding: 16px 18px; box-shadow: 0 14px 44px rgb(0 0 0 / 0.28); }
.dshcal-dialog-title { font-size: 15.5px; font-weight: 650; color: var(--dsw-alias-label-primary); margin-bottom: 12px; display: flex; align-items: center; }
.dshcal-dialog-title button { margin-left: auto; }
.dshcal-field { margin-bottom: 11px; display: flex; flex-direction: column; gap: 5px; }
.dshcal-field > label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshcal-input, .dshcal-textarea { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; color: var(--dsw-alias-label-primary); padding: 7px 9px; font-size: 13.5px; font-family: inherit; box-sizing: border-box; width: 100%; }
.dshcal-textarea { resize: vertical; min-height: 64px; }
.dshcal-input:focus, .dshcal-textarea:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px; }
.dshcal-timerow { display: flex; gap: 8px; }
.dshcal-timerow > * { flex: 1; min-width: 0; }
.dshcal-swatches { display: flex; gap: 9px; flex-wrap: wrap; }
.dshcal-swatch { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0; }
.dshcal-swatch--on { border-color: var(--dsw-alias-label-primary); }
.dshcal-swatch--red { background: #e5484d; } .dshcal-swatch--orange { background: #f76b15; }
.dshcal-swatch--yellow { background: #d1a11e; } .dshcal-swatch--green { background: #30a46c; }
.dshcal-swatch--teal { background: #00a2c7; } .dshcal-swatch--blue { background: #3e63dd; }
.dshcal-swatch--purple { background: #8e4ec6; } .dshcal-swatch--pink { background: #d6409f; }
.dshcal-dialog-actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 14px; }
.dshcal-btn-primary { border: none; border-radius: 8px; padding: 7px 15px; font-size: 13px; background: var(--dsw-alias-brand-primary); color: #fff; cursor: pointer; font-family: inherit; }
.dshcal-btn-ghost { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 7px 13px; font-size: 13px; background: transparent; color: var(--dsw-alias-label-primary); cursor: pointer; font-family: inherit; }
.dshcal-btn-danger { border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 8px; padding: 7px 13px; font-size: 13px; background: transparent; color: var(--dsw-alias-state-error-primary); cursor: pointer; font-family: inherit; margin-right: auto; }
.dshcal-hint { font-size: 12px; color: var(--dsw-alias-state-error-primary); margin-top: 2px; }
@media (max-width: 640px) {
  .dshcal-overlay { align-items: flex-end; }
  .dshcal-dialog { width: 100%; max-height: 86vh; border-radius: 16px 16px 0 0; }
  .dshcal-cell { min-height: 84px; }
  .dshcal-newbtn span { display: none; }
}
@media (hover: hover) {
  .dshcal-iconbtn:hover, .dshcal-eventrow:hover, .dshcal-taskrow:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
  .dshcal-todaybtn:hover, .dshcal-actionbtn:hover, .dshcal-btn-ghost:hover { border-color: var(--dsw-alias-border-l2); }
}
@media (pointer: coarse) {
  .dshcal-input, .dshcal-textarea { font-size: 16px; }
}
`;
    //#endregion

    //#region event dialog
    function EventDialog({ t, mode, event, defaultDayKey, onClose, onSave, onDelete }) {
      const isEdit = mode === 'edit' && event !== null && event !== undefined;
      const defaultStart = useMemo(() => {
        if (isEdit) return event.start;
        const [y, m, d] = String(defaultDayKey).split('-').map(Number);
        return new Date(y, m - 1, d, 9, 0).getTime();
      }, [isEdit, event, defaultDayKey]);
      const [title, setTitle] = useState(isEdit ? event.title : '');
      const [notes, setNotes] = useState(isEdit ? event.notes : '');
      const [color, setColor] = useState(isEdit ? event.color : 'blue');
      const [allDay, setAllDay] = useState(isEdit ? event.allDay : false);
      const [startDate, setStartDate] = useState(toDateInputValue(defaultStart));
      const [startTime, setStartTime] = useState(toTimeInputValue(defaultStart));
      const [endDate, setEndDate] = useState(isEdit && event.end !== null && event.end !== undefined ? toDateInputValue(event.end) : toDateInputValue(defaultStart + HOUR_MS));
      const [endTime, setEndTime] = useState(isEdit && event.end !== null && event.end !== undefined ? toTimeInputValue(event.end) : toTimeInputValue(defaultStart + HOUR_MS));
      const [confirming, setConfirming] = useState(false);
      const [errorText, setErrorText] = useState('');
      const [busy, setBusy] = useState(false);
      const titleRef = useRef(null);

      useEffect(() => {
        titleRef.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);

      async function submit() {
        const trimmed = title.trim();
        if (trimmed === '') { setErrorText(t('event.errorTitle')); return; }
        const start = fromInputs(startDate, startTime, allDay);
        const end = allDay ? null : fromInputs(endDate, endTime, false);
        if (!Number.isFinite(start)) { setErrorText(t('event.errorTime')); return; }
        if (!allDay && (!Number.isFinite(end) || end <= start)) { setErrorText(t('event.errorTime')); return; }
        setBusy(true);
        const payload = {
          title: trimmed.slice(0, 200), notes: notes.slice(0, 10_000), color, allDay, start, end,
          ...(isEdit ? { id: event.id } : {}),
        };
        const ok = await onSave(isEdit ? 'event-update' : 'event-add', payload);
        setBusy(false);
        if (!ok) setErrorText(t('error.action'));
      }

      return h('div', {
        className: 'dshcal-overlay',
        onClick: (e) => { if (e.target === e.currentTarget) onClose(); },
      }, h('div', { className: 'dshcal-dialog', role: 'dialog', 'aria-modal': true, 'aria-label': isEdit ? t('event.editTitle') : t('event.newTitle') },
        h('div', { className: 'dshcal-dialog-title' },
          isEdit ? t('event.editTitle') : t('event.newTitle'),
          h('button', { type: 'button', className: 'dshcal-iconbtn', 'aria-label': t('event.cancel'), onClick: onClose }, h(IconClose, { size: 16 }))),
        h('div', { className: 'dshcal-field' },
          h('label', { htmlFor: 'dshcal-ev-title' }, t('event.fieldTitle')),
          h('input', {
            id: 'dshcal-ev-title', ref: titleRef, className: 'dshcal-input', value: title, maxLength: 200,
            onChange: (e) => setTitle(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') void submit(); },
          })),
        h('div', { className: 'dshcal-field' },
          h('label', { htmlFor: 'dshcal-ev-notes' }, t('event.fieldNotes')),
          h('textarea', {
            id: 'dshcal-ev-notes', className: 'dshcal-textarea', value: notes, maxLength: 10_000,
            onChange: (e) => setNotes(e.target.value),
          })),
        h('div', { className: 'dshcal-field' },
          h('button', {
            type: 'button', className: 'dshcal-toggle', role: 'switch', 'aria-checked': allDay,
            onClick: () => setAllDay((v) => !v),
          }, h('span', { className: 'dshcal-switch' }), h('span', null, t('event.fieldAllDay')))),
        h('div', { className: 'dshcal-field' },
          h('label', null, t('event.fieldStart')),
          h('div', { className: 'dshcal-timerow' },
            h('input', { type: 'date', className: 'dshcal-input', value: startDate, onChange: (e) => setStartDate(e.target.value) }),
            allDay ? null : h('input', { type: 'time', className: 'dshcal-input', value: startTime, onChange: (e) => setStartTime(e.target.value) }))),
        h('div', { className: 'dshcal-field' },
          h('label', null, t('event.fieldEnd')),
          allDay
            ? h('span', { className: 'dshcal-empty', style: { padding: '6px 0' } }, t('day.allDay'))
            : h('div', { className: 'dshcal-timerow' },
              h('input', { type: 'date', className: 'dshcal-input', value: endDate, onChange: (e) => setEndDate(e.target.value) }),
              h('input', { type: 'time', className: 'dshcal-input', value: endTime, onChange: (e) => setEndTime(e.target.value) }))),
        h('div', { className: 'dshcal-field' },
          h('label', null, t('event.fieldColor')),
          h('div', { className: 'dshcal-swatches' },
            COLORS.map((c) => h('button', {
              key: c, type: 'button',
              className: `dshcal-swatch dshcal-swatch--${c}${color === c ? ' dshcal-swatch--on' : ''}`,
              'aria-label': c, 'aria-pressed': color === c,
              onClick: () => setColor(c),
            })))),
        errorText !== '' ? h('div', { className: 'dshcal-hint' }, errorText) : null,
        h('div', { className: 'dshcal-dialog-actions' },
          isEdit ? h('button', {
            type: 'button',
            className: 'dshcal-btn-danger',
            onClick: () => {
              if (!confirming) { setConfirming(true); return; }
              void (async () => {
                setBusy(true);
                const ok = await onDelete(event.id);
                setBusy(false);
                if (!ok) setErrorText(t('error.action'));
              })();
            },
            disabled: busy,
          }, confirming ? t('event.deleteConfirm') : t('event.delete')) : null,
          h('button', { type: 'button', className: 'dshcal-btn-ghost', onClick: onClose, disabled: busy }, t('event.cancel')),
          h('button', { type: 'button', className: 'dshcal-btn-primary', onClick: () => void submit(), disabled: busy }, t('event.save')))));
    }
    //#endregion

    //#region task card
    function TaskCard({ t, task, busy, onAction }) {
      const [confirming, setConfirming] = useState(false);
      useEffect(() => { setConfirming(false); }, [task?.id]);
      if (task === null || task === undefined) return null;
      const statusKey = `task.status.${task.status ?? 'active'}`;
      const kindKey = `task.kind.${task.kind ?? 'at'}`;
      const targetKey = `task.target.${task.targetKind ?? ''}`;
      const actions = [];
      if (task.status === 'active') {
        actions.push({ key: 'pause', label: t('task.pause'), icon: h(IconPause, { size: 13 }), run: () => onAction('schedule-set', { id: task.id, active: false }) });
      } else if (task.status === 'paused') {
        actions.push({ key: 'resume', label: t('task.resume'), icon: h(IconPlay, { size: 13 }), run: () => onAction('schedule-set', { id: task.id, active: true }) });
      }
      if (task.status !== 'ended') {
        actions.push({ key: 'run', label: t('task.runNow'), icon: h(IconBolt, { size: 13 }), run: () => onAction('schedule-run', { id: task.id }) });
        actions.push({
          key: 'delete', label: confirming ? t('task.deleteConfirm') : t('task.delete'), icon: h(IconTrash, { size: 13 }), danger: true,
          run: () => {
            if (!confirming) { setConfirming(true); return; }
            void onAction('schedule-delete', { id: task.id });
          },
        });
      }
      actions.push({
        key: 'open', label: t('task.openPage'), icon: h(IconExternal, { size: 13 }),
        run: () => { try { runtimeCtx?.layout?.selectPanel('schedules'); } catch { /* layout may be unavailable */ } },
      });
      return h('div', { className: 'dshcal-taskcard' },
        h('div', { className: 'dshcal-taskcard-head' },
          h('span', { className: 'dshcal-taskcard-title' }, task.title),
          h('span', { className: `dshcal-badge dshcal-badge--${task.status ?? 'active'}` }, t(statusKey))),
        h('div', { className: 'dshcal-taskcard-meta' },
          h('div', null, `${t(kindKey)}${task.targetKind ? ` · ${t(targetKey)}` : ''}`),
          Number.isSafeInteger(task.nextAt) ? h('div', null, `${t('task.next')}: ${new Date(task.nextAt).toLocaleString()}`) : null),
        h('div', { className: 'dshcal-taskactions' },
          actions.map((a) => h('button', {
            key: a.key, type: 'button',
            className: `dshcal-actionbtn${a.danger ? ' dshcal-actionbtn--danger' : ''}`,
            disabled: busy,
            onClick: a.run,
          }, a.icon, a.label))));
    }
    //#endregion

    //#region usage summary
    function UsageSummary({ t, day }) {
      if (!day) return null;
      const rows = [
        [t('usage.in'), day.inputTokens || 0],
        [t('usage.out'), day.outputTokens || 0],
        [t('usage.cacheRead'), day.cacheReadTokens || 0],
        [t('usage.cacheWrite'), day.cacheWriteTokens || 0],
        [t('usage.messages'), day.messages || 0],
      ];
      return h('div', { className: 'dshcal-section' },
        h('div', { className: 'dshcal-section-head' }, t('usage.title')),
        ...rows.map(([label, value]) => h('div', { key: label, className: 'dshcal-usagerow' },
          h('span', null, label), h('strong', null, fmtTokens(value)))));
    }
    //#endregion

    //#region app
    function CalendarApp({ t }) {
      const todayKey = dateKeyOf(new Date());
      const [view, setView] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });
      const [selected, setSelected] = useState(todayKey);
      const [data, setData] = useState(null);
      const [prefs, setPrefs] = useState({ showUsage: false, showSchedules: true });
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState('');
      const [dialog, setDialog] = useState(null);
      const [taskCardId, setTaskCardId] = useState(null);
      const [busy, setBusy] = useState(false);

      const from = useMemo(() => new Date(view.year, view.month, 1).getTime(), [view]);
      const to = useMemo(() => new Date(view.year, view.month + 1, 1).getTime(), [view]);

      const load = useCallback(async () => {
        setLoading(true);
        try {
          const tz = -new Date().getTimezoneOffset();
          const response = await fetch(`${API}/state?from=${from}&to=${to}&tz=${tz}`, { cache: 'no-store' });
          const json = await response.json();
          if (!json.ok) throw new Error(json.error || t('error.load'));
          setData(json);
          if (json.prefs) setPrefs(json.prefs);
          setError('');
        } catch (e) {
          setError(String(e?.message ?? e));
        } finally {
          setLoading(false);
        }
      }, [from, to, t]);

      useEffect(() => { void load(); }, [load]);

      const mutate = useCallback(async (op, body) => {
        setBusy(true);
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ op, ...(body ?? {}) }),
          });
          const json = await response.json();
          if (!json.ok) throw new Error(json.error || t('error.action'));
          setError('');
          await load();
          return json;
        } catch (e) {
          setError(String(e?.message ?? e));
          return null;
        } finally {
          setBusy(false);
        }
      }, [load, t]);

      const grid = useMemo(() => {
        const firstDow = new Date(view.year, view.month, 1).getDay();
        const cells = [];
        for (let i = 0; i < 42; i += 1) {
          const date = new Date(view.year, view.month, 1 - firstDow + i);
          const cellStart = date.getTime();
          const cellEnd = new Date(view.year, view.month, 1 - firstDow + i + 1).getTime();
          cells.push({
            key: dateKeyOf(date), date, cellStart, cellEnd,
            inMonth: date.getMonth() === view.month,
            isToday: dateKeyOf(date) === todayKey,
          });
        }
        return cells;
      }, [view, todayKey]);

      const events = data?.events ?? [];
      const schedule = data?.schedule ?? { available: false, tasks: [], occurrences: [], executed: [] };
      const usage = data?.usage ?? { available: false, days: {} };
      const tasksById = useMemo(() => {
        const map = new Map();
        for (const task of schedule.tasks ?? []) map.set(task.id, task);
        return map;
      }, [schedule.tasks]);

      const byDay = useMemo(() => {
        const map = new Map();
        for (const cell of grid) map.set(cell.key, { events: [], upcoming: [], executed: [], collapsed: [] });
        for (const event of events) {
          for (const cell of grid) {
            let overlaps;
            if (event.allDay) {
              const end = event.end ?? event.start + DAY_MS;
              overlaps = event.start < cell.cellEnd && end > cell.cellStart;
            } else if (event.end === null || event.end === undefined) {
              overlaps = event.start >= cell.cellStart && event.start < cell.cellEnd;
            } else {
              overlaps = event.start < cell.cellEnd && event.end > cell.cellStart;
            }
            if (overlaps) map.get(cell.key).events.push(event);
          }
        }
        for (const occ of schedule.occurrences ?? []) {
          if (occ.at === null || occ.at === undefined) {
            const first = grid[0];
            if (first !== undefined) map.get(first.key).collapsed.push(occ);
            continue;
          }
          const key = dateKeyOf(new Date(occ.at));
          const bucket = map.get(key);
          if (bucket !== undefined) bucket.upcoming.push(occ);
        }
        for (const rec of schedule.executed ?? []) {
          const key = dateKeyOf(new Date(rec.at));
          const bucket = map.get(key);
          if (bucket !== undefined) bucket.executed.push(rec);
        }
        return map;
      }, [grid, events, schedule.occurrences, schedule.executed]);

      const maxUsage = useMemo(() => {
        let max = 0;
        for (const cell of grid) max = Math.max(max, usageTotal(usage.days?.[cell.key]));
        return max;
      }, [grid, usage.days]);

      const selectedBucket = byDay.get(selected);
      const selectedDate = useMemo(() => {
        const [y, m, d] = selected.split('-').map(Number);
        return new Date(y, m - 1, d);
      }, [selected]);
      const taskCard = taskCardId !== null ? (tasksById.get(taskCardId) ?? null) : null;

      function shiftMonth(delta) {
        setView((v) => {
          const d = new Date(v.year, v.month + delta, 1);
          return { year: d.getFullYear(), month: d.getMonth() };
        });
        setTaskCardId(null);
      }

      function goToday() {
        const d = new Date();
        setView({ year: d.getFullYear(), month: d.getMonth() });
        setSelected(todayKey);
        setTaskCardId(null);
      }

      async function togglePref(key) {
        const next = !prefs[key];
        setPrefs((p) => ({ ...p, [key]: next }));
        const json = await mutate('prefs-set', { [key]: next });
        if (json === null) setPrefs((p) => ({ ...p, [key]: !next }));
      }

      const weekdayKeys = ['weekday.sun', 'weekday.mon', 'weekday.tue', 'weekday.wed', 'weekday.thu', 'weekday.fri', 'weekday.sat'];
      const monthTitle = `${t(`month.${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][view.month]}`)} ${view.year}`;

      return h('div', { className: 'dshcal-app' },
        h('div', { className: 'dshcal-header' },
          h('span', { className: 'dshcal-title' }, monthTitle),
          h('span', { className: 'dshcal-navbtns' },
            h('button', { type: 'button', className: 'dshcal-iconbtn', 'aria-label': t('header.prev'), title: t('header.prev'), onClick: () => shiftMonth(-1) }, h(IconChevronLeft, { size: 17 })),
            h('button', { type: 'button', className: 'dshcal-iconbtn', 'aria-label': t('header.next'), title: t('header.next'), onClick: () => shiftMonth(1) }, h(IconChevronRight, { size: 17 }))),
          h('button', { type: 'button', className: 'dshcal-todaybtn', onClick: goToday }, t('header.today')),
          h('span', { className: 'dshcal-headtools' },
            h('button', {
              type: 'button', className: 'dshcal-toggle', role: 'switch', 'aria-checked': prefs.showUsage,
              title: t('header.showUsage'), onClick: () => void togglePref('showUsage'),
            }, h('span', { className: 'dshcal-switch' }), h('span', null, t('header.showUsage'))),
            h('button', {
              type: 'button', className: 'dshcal-toggle', role: 'switch', 'aria-checked': prefs.showSchedules,
              title: t('header.showSchedules'), onClick: () => void togglePref('showSchedules'),
            }, h('span', { className: 'dshcal-switch' }), h('span', null, t('header.showSchedules'))),
            h('button', {
              type: 'button', className: 'dshcal-newbtn',
              onClick: () => { setTaskCardId(null); setDialog({ mode: 'new' }); },
            }, h(IconPlus, { size: 15 }), h('span', null, t('header.newEvent'))))),
        error !== '' ? h('div', { className: 'dshcal-errorbar' },
          h('span', null, `${t('error.load')} ${error}`),
          h('button', { type: 'button', onClick: () => void load() }, t('error.retry'))) : null,
        h('div', { className: 'dshcal-body' },
        h('div', { className: 'dshcal-gridwrap' },
        h('div', { className: 'dshcal-weekrow' },
          weekdayKeys.map((key) => h('span', { key, className: 'dshcal-weekday' }, t(key)))),
        h('div', { className: 'dshcal-grid' },
          grid.map((cell) => {
            const bucket = byDay.get(cell.key);
            const dayEvents = bucket?.events ?? [];
            const upcoming = bucket?.upcoming ?? [];
            const executed = bucket?.executed ?? [];
            const collapsed = bucket?.collapsed ?? [];
            const usageDay = usage.days?.[cell.key];
            const total = usageTotal(usageDay);
            const chips = [];
            const visible = [...dayEvents].sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.start - b.start);
            const shown = visible.slice(0, 3);
            for (const event of shown) {
              chips.push(h('button', {
                key: `ev-${event.id}`, type: 'button',
                className: `dshcal-chip dshcal-chip--${event.color}`,
                title: event.title,
                onClick: (e) => { e.stopPropagation(); setSelected(cell.key); setDialog({ mode: 'edit', event }); },
              }, h('span', { className: 'dshcal-chip-time' }, event.allDay ? t('day.allDay') : fmtClock(event.start)), ' ', event.title));
            }
            if (prefs.showSchedules && schedule.available) {
              for (const occ of upcoming.slice(0, 2)) {
                chips.push(h('button', {
                  key: `occ-${occ.taskId}-${occ.at}`, type: 'button',
                  className: 'dshcal-chip dshcal-chip--task',
                  title: occ.title,
                  onClick: (e) => { e.stopPropagation(); setSelected(cell.key); setTaskCardId(occ.taskId); },
                }, h(IconClock, { size: 11 }), h('span', { className: 'dshcal-chip-time' }, fmtClock(occ.at)), ' ', occ.title));
              }
              for (const rec of executed.slice(0, 1)) {
                chips.push(h('button', {
                  key: `exe-${rec.taskId}-${rec.at}`, type: 'button',
                  className: 'dshcal-chip dshcal-chip--task dshcal-chip--executed',
                  title: rec.title,
                  onClick: (e) => { e.stopPropagation(); setSelected(cell.key); setTaskCardId(rec.taskId); },
                }, h(IconCheck, { size: 11 }), h('span', { className: 'dshcal-chip-time' }, fmtClock(rec.at)), ' ', rec.title));
              }
              for (const occ of collapsed) {
                chips.push(h('span', {
                  key: `col-${occ.taskId}`, className: 'dshcal-chip dshcal-chip--collapsed', title: occ.title,
                }, t('grid.collapsed'), ' ', occ.title));
              }
            }
            const overflow = Math.max(0, visible.length - shown.length) + Math.max(0, upcoming.length - 2) + Math.max(0, executed.length - 1);
            return h('div', {
              key: cell.key,
              className: `dshcal-cell${cell.inMonth ? '' : ' dshcal-cell--other'}${cell.isToday ? ' dshcal-cell--today' : ''}${selected === cell.key ? ' dshcal-cell--selected' : ''}`,
              onClick: () => { setSelected(cell.key); setTaskCardId(null); },
            },
              h('span', { className: 'dshcal-dayrow' },
                h('span', { className: 'dshcal-daynum' }, cell.date.getDate()),
                prefs.showUsage && usage.available && total > 0
                  ? h('span', {
                    className: 'dshcal-usedot',
                    style: { opacity: maxUsage > 0 ? 0.3 + 0.7 * (total / maxUsage) : 0.5 },
                    title: `${fmtTokens(total)} · ${t('usage.in')} ${fmtTokens(usageDay.inputTokens)} · ${t('usage.out')} ${fmtTokens(usageDay.outputTokens)}`,
                  })
                  : null),
              ...chips,
              overflow > 0 ? h('button', {
                key: 'more', type: 'button', className: 'dshcal-more',
                onClick: (e) => { e.stopPropagation(); setSelected(cell.key); },
              }, t('grid.more').replace('{n}', String(overflow))) : null);
          })),
        ),
        h('div', { className: 'dshcal-panel' },
            h('div', { className: 'dshcal-panel-title' },
              selectedDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
              + (selectedDate.getFullYear() === new Date().getFullYear() ? '' : ` ${selectedDate.getFullYear()}`)),
            loading && data === null ? h('div', { className: 'dshcal-empty' }, t('loading')) : null,
            prefs.showUsage && usage.available ? h(UsageSummary, { t, day: usage.days?.[selected] }) : null,
            h('div', { className: 'dshcal-section' },
              h('div', { className: 'dshcal-section-head' }, t('day.events')),
              (selectedBucket?.events ?? []).length === 0
                ? h('div', { className: 'dshcal-empty' }, t('day.empty'))
                : (selectedBucket?.events ?? []).map((event) => h('button', {
                  key: event.id, type: 'button', className: 'dshcal-eventrow',
                  onClick: () => setDialog({ mode: 'edit', event }),
                },
                  h('span', { className: `dshcal-eventdot dshcal-eventdot--${event.color}` }),
                  h('span', { className: 'dshcal-eventtime' }, event.allDay ? t('day.allDay') : `${fmtClock(event.start)}${event.end !== null && event.end !== undefined ? `–${fmtClock(event.end)}` : ''}`),
                  h('span', { className: 'dshcal-eventtitle' }, event.title)))),
            prefs.showSchedules && schedule.available ? h('div', { className: 'dshcal-section' },
              h('div', { className: 'dshcal-section-head' },
                h(IconClock, { size: 12 }), t('day.schedule')),
              (selectedBucket?.upcoming ?? []).length === 0 && (selectedBucket?.executed ?? []).length === 0
                ? h('div', { className: 'dshcal-empty' }, t('day.empty'))
                : h(React.Fragment, null,
                  (selectedBucket?.upcoming ?? []).map((occ) => h('button', {
                    key: `occ-${occ.taskId}-${occ.at}`, type: 'button', className: 'dshcal-taskrow',
                    onClick: () => setTaskCardId(occ.taskId),
                  },
                    h(IconClock, { size: 13 }),
                    h('span', { className: 'dshcal-taskrow-time' }, fmtClock(occ.at)),
                    h('span', { className: 'dshcal-taskrow-title' }, occ.title))),
                  (selectedBucket?.executed ?? []).map((rec) => h('button', {
                    key: `exe-${rec.taskId}-${rec.at}`, type: 'button', className: 'dshcal-taskrow dshcal-taskrow--executed',
                    onClick: () => setTaskCardId(rec.taskId),
                  },
                    h(IconCheck, { size: 13 }),
                    h('span', { className: 'dshcal-taskrow-time' }, fmtClock(rec.at)),
                    h('span', { className: 'dshcal-taskrow-title' }, rec.title)))),
              taskCard !== null ? h(TaskCard, {
                t, task: taskCard, busy,
                onAction: async (op, body) => {
                  const json = await mutate(op, body);
                  if (json !== null && op === 'schedule-delete') setTaskCardId(null);
                },
              }) : null) : null)
        ),
        dialog !== null ? h(EventDialog, {
          t,
          mode: dialog.mode,
          event: dialog.event ?? null,
          defaultDayKey: selected,
          onClose: () => setDialog(null),
          onSave: async (op, payload) => {
            const json = await mutate(op, payload);
            if (json !== null) setDialog(null);
            return json !== null;
          },
          onDelete: async (id) => {
            const json = await mutate('event-delete', { id });
            if (json !== null) setDialog(null);
            return json !== null;
          },
        }) : null);
    }
    //#endregion

    //#region page
    function CalendarPage({ t }) {
      return h('div', { className: 'dshcal-page' }, h(CalendarApp, { t }));
    }
    //#endregion

    //#region entries
    function CalendarNavIcon({ size }) {
      return h(IconCalendarNav, { size: size ?? 16 });
    }
    //#endregion

    //#region apply
    function apply(ctx) {
      runtimeCtx = ctx;
      ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-calendar: dictionary');
      ctx.effect(() => {
        const style = document.createElement('style');
        style.dataset.plugin = '@local/dsh-calendar';
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'dsh-calendar: styles');

      const t = ctx.locale.bind(NS);

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 41,
        locale: NS,
        label: () => t('menu.label'),
      }, CalendarNavIcon));

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, CalendarPage));
    }
    //#endregion

    return { inject: ['slots', 'locale', 'layout'], apply };
  },
});