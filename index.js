/**
 * Host half of the calendar bundle.
 *
 * Owns everything that must not live in the browser:
 *  - the durable event store (manual events) opened over the profile's
 *    `storageDomain` facility, plus the global UI preferences (the two
 *    grid markers);
 *  - one set of operations shared by both callers — the browser page talks
 *    to it through the `/api/calendar` prefix route, the agent talks to it
 *    through the `calendar` tool (one operation, two callers);
 *  - the live integration with Host automation tasks: the `schedule`
 *    service catalog is expanded into calendar occurrences with the same
 *    recurrence engine the delivery runtime uses (`@deepseek-ai/dsh-util-time`
 *    `Cron`/`RRule` + Temporal local wall-clock resolution), and delivered
 *    execution records come from `schedule.history()`;
 *  - the per-day token-usage aggregation: sessions active inside the viewed
 *    window are read through `sessionQuery.readSession()` and their
 *    `assistant/message` usage samples are folded per local day.
 *
 * All event mutations run through one promise chain so the UI and the agent
 * can never interleave a read-modify-write on the same records.
 */
import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { Cron, RRule, resolveLocalInstant, canonicalizeTimeZone } from "@deepseek-ai/dsh-util-time";
import { z as Z } from "zod";

const ENTRY_ID = "calendar";
const API_PREFIX = "/api/calendar";
const MAX_TITLE = 200;
const MAX_NOTES = 10_000;
const MAX_OCCURRENCES_PER_TASK = 62;
const USAGE_TTL_MS = 60_000;
const MAX_USAGE_SESSIONS = 250;
const DAY_MS = 86_400_000;

/** Core services: the route carrier, the storage facility, and the tool registry. */
const inject = ["webServer", "storageDomain", "tools"];

const EventZ = Z.object({
	id: Z.string(),
	title: Z.string(),
	notes: Z.string(),
	color: Z.string(),
	allDay: Z.boolean(),
	start: Z.number(),
	end: Z.number().nullable(),
	createdAt: Z.number(),
	updatedAt: Z.number(),
});

const MetaZ = Z.object({
	schema: Z.number(),
	showUsage: Z.boolean(),
	showSchedules: Z.boolean(),
});

const DOMAIN_SPEC = {
	name: "calendar",
	version: 1,
	layout: "single",
	invalidRecords: "backup-and-skip",
	global: { schema: MetaZ, initial: { schema: 1, showUsage: false, showSchedules: true } },
	tables: {
		events: { valueSchema: EventZ },
	},
};

/** The eight event colors, in swatch order. */
const EVENT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];

const now = () => Date.now();
const shortId = () => randomUUID().replaceAll("-", "").slice(0, 10);

function cleanText(value, max) {
	return String(value ?? "").trim().slice(0, max);
}

function requireText(value, field, max) {
	const text = cleanText(value, max);
	if (text === "") throw new Error(`欄位 ${field} 不可為空`);
	return text;
}

function requireEpoch(value, field) {
	const epoch = typeof value === "number" ? value : Number(value);
	if (!Number.isSafeInteger(epoch)) throw new Error(`欄位 ${field} 必須是 epoch 毫秒整數`);
	return epoch;
}

// ---------------------------------------------------------------- occurrence expansion

/** Parse a `HH:mm[:ss[.fff]]` wall-clock time into calendar fields. */
export function parseWallClockTime(text) {
	const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(text ?? "").trim());
	if (match === null) return null;
	const hour = Number(match[1]);
	const minute = Number(match[2]);
	const second = match[3] === undefined ? 0 : Number(match[3]);
	const millisecond = match[4] === undefined ? 0 : Number(match[4].padEnd(3, "0"));
	if (hour > 23 || minute > 59 || second > 59) return null;
	return { hour, minute, second, millisecond };
}

/** ISO weekday (Mon=1..Sun=7) to cron day-of-week (Sun=0..Sat=6). */
function isoWeekdayToCron(iso) {
	return iso % 7;
}

function zonedInstant(epoch, timeZone) {
	// The polyfill ships the pre-final proposal naming: PlainDateTime via toZonedDateTimeISO.
	return Temporal.Instant.fromEpochMilliseconds(epoch).toZonedDateTimeISO(timeZone);
}

/**
 * Expand one automation task record into the occurrence epochs inside
 * `[from, to)` that are still in the future (`>= nowMs`). Past occurrences
 * are not hypothetical here: they come from the delivery history instead, so
 * a planned occurrence that was already delivered never shows up twice.
 *
 * Pure and exported for tests. `record` is a durable ScheduleRecord; the
 * recurrence engines are the same ones the delivery runtime uses.
 */
export function expandTaskOccurrences(record, from, to, nowMs) {
	const empty = { occurrences: [], truncated: false };
	if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from) return empty;
	const start = Math.max(from, Number.isSafeInteger(nowMs) ? nowMs : from);
	if (to <= start) return empty;
	const kind = record?.kind;
	const scheduledAtMs = typeof record?.scheduledAt === "string" ? Date.parse(record.scheduledAt) : Number.NaN;

	if (kind === "at" || kind === "after") {
		if (!Number.isSafeInteger(scheduledAtMs)) return empty;
		return scheduledAtMs >= start && scheduledAtMs < to ? { occurrences: [scheduledAtMs], truncated: false } : empty;
	}

	if (kind === "every") {
		const step = Number(record.everySeconds) * 1000;
		if (!Number.isSafeInteger(scheduledAtMs) || !Number.isFinite(step) || step <= 0) return empty;
		let cursor = scheduledAtMs;
		if (cursor < start) cursor += Math.ceil((start - cursor) / step) * step;
		const occurrences = [];
		let truncated = false;
		while (cursor < to) {
			if (occurrences.length >= MAX_OCCURRENCES_PER_TASK) {
				truncated = true;
				break;
			}
			occurrences.push(cursor);
			cursor += step;
		}
		return { occurrences, truncated };
	}

	if (kind === "daily" || kind === "weekly") {
		const clock = parseWallClockTime(record.time);
		if (clock === null) return empty;
		let timeZone;
		try {
			const canonical = canonicalizeTimeZone(String(record.timeZone ?? "UTC"));
			if (canonical.kind !== "accepted") return empty;
			timeZone = canonical.timeZone;
		} catch {
			return empty;
		}
		const wanted = kind === "weekly" && Array.isArray(record.weekdays) ? new Set(record.weekdays) : null;
		const occurrences = [];
		let truncated = false;
		let zoned;
		try {
			zoned = zonedInstant(start, timeZone);
		} catch {
			return empty;
		}
		const endZoned = zonedInstant(to, timeZone);
		let guard = 0;
		// The pinned polyfill (0.5.1) predates the final naming: add() not plus(), epochMilliseconds for ordering.
		while (zoned.epochMilliseconds <= endZoned.epochMilliseconds && guard < 400) {
			guard += 1;
			if (wanted === null || wanted.has(zoned.dayOfWeek)) {
				let epoch;
				try {
					epoch = resolveLocalInstant({
						year: zoned.year, month: zoned.month, day: zoned.day,
						hour: clock.hour, minute: clock.minute, second: clock.second, millisecond: clock.millisecond,
					}, timeZone);
				} catch {
					epoch = undefined;
				}
				if (epoch !== undefined && epoch >= start && epoch < to) {
					if (occurrences.length >= MAX_OCCURRENCES_PER_TASK) {
						truncated = true;
						break;
					}
					occurrences.push(epoch);
				}
			}
			zoned = zoned.add({ days: 1 });
		}
		return { occurrences, truncated };
	}

	if (kind === "cron" || kind === "rrule") {
		let rule;
		if (kind === "cron") {
			const parsed = Cron.parse(String(record.expression ?? ""), String(record.timeZone ?? "UTC"));
			if (parsed.kind !== "accepted") return empty;
			rule = parsed.rule;
		} else {
			const parsed = RRule.parse(String(record.rrule ?? ""));
			if (parsed.kind !== "accepted") return empty;
			rule = parsed.rule;
		}
		const occurrences = [];
		let truncated = false;
		let cursor = start - 1;
		let guard = 0;
		while (guard < MAX_OCCURRENCES_PER_TASK + 2) {
			guard += 1;
			let nextIso;
			try {
				nextIso = rule.next(cursor);
			} catch {
				break;
			}
			if (nextIso === undefined) break;
			const at = Date.parse(nextIso);
			if (!Number.isSafeInteger(at) || at >= to) break;
			if (occurrences.length >= MAX_OCCURRENCES_PER_TASK) {
				truncated = true;
				break;
			}
			occurrences.push(at);
			cursor = at;
		}
		return { occurrences, truncated };
	}

	return empty;
}

// ---------------------------------------------------------------- usage folding

/** Local `YYYY-MM-DD` key of an instant under a fixed minute offset from UTC. */
export function dayKeyInOffset(epoch, offsetMinutes) {
	const offset = Number.isFinite(offsetMinutes) ? offsetMinutes : 0;
	return new Date(epoch + offset * 60_000).toISOString().slice(0, 10);
}

/**
 * Fold raw session events into per-day token totals. Pure and exported for
 * tests: `events` are `{ time, usage }` samples (usage may be absent).
 */
export function foldUsageEvents(events, from, to, offsetMinutes) {
	const days = {};
	for (const event of events ?? []) {
		const time = Number(event?.time);
		const usage = event?.usage;
		if (!Number.isSafeInteger(time) || time < from || time >= to) continue;
		if (usage === null || typeof usage !== "object") continue;
		const key = dayKeyInOffset(time, offsetMinutes);
		const entry = days[key] ?? (days[key] = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, messages: 0 });
		entry.inputTokens += Number(usage.inputTokens) || 0;
		entry.outputTokens += Number(usage.outputTokens) || 0;
		entry.cacheReadTokens += Number(usage.cacheReadTokens) || 0;
		entry.cacheWriteTokens += Number(usage.cacheWriteTokens) || 0;
		entry.messages += 1;
	}
	return days;
}

/** Events overlapping `[from, to)`; an open-ended timed event is a point at its start, an open all-day event covers one day. */
export function eventOverlapsWindow(event, from, to) {
	if (event.allDay) {
		const end = event.end ?? event.start + DAY_MS;
		return event.start < to && end > from;
	}
	if (event.end === null || event.end === undefined) return event.start >= from && event.start < to;
	return event.start < to && event.end > from;
}

// ---------------------------------------------------------------- apply

function apply(ctx) {
	const entryId = ctx.fiber?.entry?.options?.id ?? ENTRY_ID;

	const storageDomain = ctx.get("storageDomain");
	const webServer = ctx.get("webServer");
	const tools = ctx.get("tools");

	// ---------------------------------------------------------------- store
	let domain = null;
	let disposed = false;

	ctx.effect(() => {
		void (async () => {
			if (storageDomain === undefined || storageDomain === null) {
				ctx.logger.warn("calendar: storageDomain service missing — calendar features disabled");
				return;
			}
			const openOnce = async () => {
				try {
					return await storageDomain.open(DOMAIN_SPEC);
				} catch (error) {
					// A previous failed activation may have leaked the handle; close the orphan and retry once.
					if (!String(error?.message ?? error).includes("already open")) throw error;
					const orphan = storageDomain.get?.(DOMAIN_SPEC.name);
					if (orphan !== undefined) {
						try { await orphan.close(); } catch { /* the retry surfaces the real cause */ }
					}
					return await storageDomain.open(DOMAIN_SPEC);
				}
			};
			try {
				const opened = await openOnce();
				if (disposed) {
					void opened.close().catch(() => undefined);
					return;
				}
				domain = opened;
				ctx.logger.info(`calendar: store opened (${opened.table("events").size} events)`);
			} catch (error) {
				ctx.logger.warn(`calendar: store open failed: ${String(error?.message ?? error)}`);
			}
		})().catch(() => { /* logged above */ });
		return () => {
			disposed = true;
			const current = domain;
			domain = null;
			if (current !== null) void current.close().catch(() => undefined);
		};
	}, `${entryId}: store`);

	// ---------------------------------------------------------------- serialization
	let mutationChain = Promise.resolve();
	function serial(task) {
		const run = mutationChain.then(task, task);
		mutationChain = run.then(() => undefined, () => undefined);
		return run;
	}

	const err = (error) => ({ ok: false, error: String(error?.message ?? error).slice(0, 300) });

	function eventsTable() {
		return domain.table("events");
	}

	function rowsOf(table) {
		return [...table.entries()].map(([, value]) => value);
	}

	function prefs() {
		const meta = domain.global.get();
		return { showUsage: meta.showUsage === true, showSchedules: meta.showSchedules !== false };
	}

	// ---------------------------------------------------------------- event validation
	function validateEventInput(input, existing) {
		const title = requireText(input.title ?? existing?.title, "title", MAX_TITLE);
		const notes = cleanText(input.notes ?? existing?.notes ?? "", MAX_NOTES);
		const colorRaw = input.color ?? existing?.color ?? EVENT_COLORS[0];
		const color = EVENT_COLORS.includes(colorRaw) ? colorRaw : EVENT_COLORS[0];
		const allDay = input.allDay === undefined ? (existing?.allDay ?? false) : input.allDay === true;
		const start = requireEpoch(input.start ?? existing?.start, "start");
		let end;
		if (input.end === undefined) end = existing?.end ?? null;
		else if (input.end === null) end = null;
		else end = requireEpoch(input.end, "end");
		if (end !== null) {
			if (allDay) {
				if (end < start) throw new Error("結束日期不可早於開始日期");
			} else if (end <= start) {
				throw new Error("結束時間必須晚於開始時間");
			}
		}
		return { title, notes, color, allDay, start, end };
	}

	function eventView(event) {
		return {
			id: event.id, title: event.title, notes: event.notes, color: event.color,
			allDay: event.allDay, start: event.start, end: event.end,
			createdAt: event.createdAt, updatedAt: event.updatedAt,
		};
	}

	// ---------------------------------------------------------------- schedule integration
	async function buildScheduleView(from, to) {
		const schedule = ctx.get("schedule");
		if (schedule === undefined || schedule === null) {
			return { available: false, tasks: [], occurrences: [], executed: [] };
		}
		let catalog;
		try {
			catalog = await schedule.catalog();
		} catch (error) {
			ctx.logger.warn(`calendar: schedule catalog read failed: ${String(error?.message ?? error)}`);
			return { available: false, tasks: [], occurrences: [], executed: [] };
		}
		const stamp = now();
		const tasks = [];
		const occurrences = [];
		const executed = [];
		for (const task of catalog) {
			// ScheduleCatalogEntry flattens the durable record's fields onto the entry itself.
			const record = task;
			if (record === undefined || typeof record !== "object" || typeof record.kind !== "string") continue;
			const nextAt = typeof record.scheduledAt === "string" ? Date.parse(record.scheduledAt) : Number.NaN;
			tasks.push({
				id: task.id,
				title: record.title,
				kind: record.kind,
				status: task.status,
				targetKind: task.target?.kind ?? "",
				nextAt: Number.isSafeInteger(nextAt) ? nextAt : null,
			});
			if (task.status !== "ended") {
				const expanded = expandTaskOccurrences(record, from, to, stamp);
				for (const at of expanded.occurrences) {
					occurrences.push({ taskId: task.id, title: record.title, kind: record.kind, status: task.status, at });
				}
				if (expanded.truncated) {
					occurrences.push({ taskId: task.id, title: record.title, kind: record.kind, status: task.status, at: null, collapsed: true });
				}
			}
			try {
				const page = await schedule.history({ id: task.id, limit: 100 });
				if (Array.isArray(page?.records)) {
					for (const receipt of page.records) {
						const at = Date.parse(receipt?.deliveredAt ?? receipt?.scheduledAt ?? "");
						if (!Number.isSafeInteger(at) || at < from || at >= to) continue;
						executed.push({
							taskId: task.id, title: record.title, kind: record.kind,
							at, scheduledAt: receipt.scheduledAt ?? "",
							targetSessionId: receipt.targetSessionId ?? "",
						});
					}
				}
			} catch { /* a task without readable history simply shows no executions */ }
		}
		return { available: true, tasks, occurrences, executed };
	}

	// ---------------------------------------------------------------- usage aggregation
	const usageCache = new Map();

	async function collectUsage(from, to, offsetMinutes) {
		const controller = ctx.get("sessionController");
		const query = ctx.get("sessionQuery");
		if (controller === undefined || controller === null || query === undefined || query === null) {
			return { available: false, days: {} };
		}
		const key = `${from}:${to}:${Number(offsetMinutes) || 0}`;
		const cached = usageCache.get(key);
		if (cached !== undefined && Date.now() - cached.at < USAGE_TTL_MS) return cached.data;
		try {
			const listed = await controller.list({}, AbortSignal.timeout(30_000));
			const candidates = (listed?.items ?? [])
				.filter((item) => item.blank !== true && Number.isSafeInteger(item.updatedAt) && item.updatedAt >= from - 5 * 60_000)
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.slice(0, MAX_USAGE_SESSIONS);
			const events = [];
			for (const item of candidates) {
				try {
					const snapshot = await query.readSession(item.sessionId);
					for (const event of snapshot?.events ?? []) {
						if (event?.type !== "assistant/message") continue;
						events.push({ time: event.time, usage: event.data?.usage ?? null });
					}
				} catch { /* an unreadable session log is skipped, not fatal */ }
			}
			const data = { available: true, days: foldUsageEvents(events, from, to, offsetMinutes) };
			usageCache.set(key, { at: Date.now(), data });
			if (usageCache.size > 12) {
				const oldest = [...usageCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
				if (oldest !== undefined) usageCache.delete(oldest[0]);
			}
			return data;
		} catch (error) {
			ctx.logger.warn(`calendar: usage aggregation failed: ${String(error?.message ?? error)}`);
			return { available: false, days: {} };
		}
	}

	// ---------------------------------------------------------------- operations
	function currentMonthWindow() {
		const stamp = now();
		const date = new Date(stamp);
		const from = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
		const to = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
		return { from, to };
	}

	function windowOf(input) {
		const toEpoch = (value) => {
			if (value === null || value === undefined || value === "") return undefined;
			const epoch = Number(value);
			return Number.isSafeInteger(epoch) ? epoch : undefined;
		};
		let { from, to } = input ?? {};
		from = toEpoch(from);
		to = toEpoch(to);
		if (from === undefined || to === undefined || to <= from) {
			const fallback = currentMonthWindow();
			if (from === undefined) from = fallback.from;
			if (to === undefined) to = fallback.to;
		}
		// Bound the window so a mistyped range cannot demand a year of aggregation.
		if (to - from > 400 * DAY_MS) to = from + 400 * DAY_MS;
		return { from, to };
	}

	const ops = {
		async month(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			const { from, to } = windowOf(input);
			const offsetMinutes = Number.isFinite(Number(input?.offsetMinutes)) ? Number(input.offsetMinutes) : 0;
			const events = rowsOf(eventsTable())
				.filter((event) => eventOverlapsWindow(event, from, to))
				.sort((a, b) => a.start - b.start || a.createdAt - b.createdAt)
				.map(eventView);
			const showSchedules = prefs().showSchedules && input?.includeSchedules !== false;
			const schedule = showSchedules ? await buildScheduleView(from, to) : { available: false, tasks: [], occurrences: [], executed: [] };
			const showUsage = prefs().showUsage && input?.includeUsage !== false;
			const usage = showUsage ? await collectUsage(from, to, offsetMinutes) : { available: false, days: {}, skipped: true };
			return { ok: true, summary: `已讀取 ${from}–${to} 的月曆資料`, from, to, events, schedule, usage, prefs: prefs() };
		},

		async eventList(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			const { from, to } = windowOf(input);
			const events = rowsOf(eventsTable())
				.filter((event) => eventOverlapsWindow(event, from, to))
				.sort((a, b) => a.start - b.start || a.createdAt - b.createdAt)
				.map(eventView);
			return { ok: true, summary: `區間內共 ${events.length} 個行程`, from, to, events };
		},

		async eventAdd(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			return serial(async () => {
				const fields = validateEventInput(input);
				const event = { id: shortId(), ...fields, createdAt: now(), updatedAt: now() };
				await eventsTable().put(event.id, event);
				return { ok: true, summary: `已新增行程「${event.title}」`, event: eventView(event) };
			});
		},

		async eventUpdate(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			const id = String(input?.id ?? "");
			if (id === "") throw new Error("缺少行程 id");
			return serial(async () => {
				const table = eventsTable();
				const existing = table.get(id);
				if (existing === undefined) throw new Error(`找不到行程 ${id}`);
				const fields = validateEventInput(input, existing);
				const event = { ...existing, ...fields, updatedAt: now() };
				await table.put(id, event);
				return { ok: true, summary: `已更新行程「${event.title}」`, event: eventView(event) };
			});
		},

		async eventDelete(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			const id = String(input?.id ?? "");
			if (id === "") throw new Error("缺少行程 id");
			return serial(async () => {
				const table = eventsTable();
				const existing = table.get(id);
				if (existing === undefined) throw new Error(`找不到行程 ${id}`);
				await table.delete(id);
				return { ok: true, summary: `已刪除行程「${existing.title}」`, event: eventView(existing) };
			});
		},

		async usage(input) {
			const { from, to } = windowOf(input);
			const offsetMinutes = Number.isFinite(Number(input?.offsetMinutes)) ? Number(input.offsetMinutes) : 0;
			const usage = await collectUsage(from, to, offsetMinutes);
			return { ok: true, summary: usage.available ? "已彙整每日 token 用量" : "用量服務不可用", from, to, usage };
		},

		async schedules(input) {
			const { from, to } = windowOf(input);
			const schedule = await buildScheduleView(from, to);
			return { ok: true, summary: schedule.available ? `區間內 ${schedule.tasks.length} 個任務、${schedule.occurrences.length} 個展開 occurrence、${schedule.executed.length} 筆已執行記錄` : "排程服務不可用", from, to, schedule };
		},

		async scheduleSet(input) {
			const schedule = ctx.get("schedule");
			if (schedule === undefined || schedule === null) throw new Error("排程服務不存在");
			const id = String(input?.id ?? "");
			if (id === "") throw new Error("缺少任務 id");
			const patch = {};
			if (input.title !== undefined) patch.title = requireText(input.title, "title", 120);
			if (input.prompt !== undefined) patch.prompt = requireText(input.prompt, "prompt", 100_000);
			if (input.active !== undefined) patch.active = input.active === true;
			if (Object.keys(patch).length === 0) throw new Error("沒有要更新的欄位（title/prompt/active）");
			const result = await schedule.edit({ id, action: "update", patch });
			if (result?.code === "schedule_not_found") throw new Error(`找不到任務 ${id}`);
			if (result?.code === "schedule_conflict") throw new Error(`任務 ${id} 已被其他變更修改，請重試`);
			if (result === undefined || result.code !== undefined) throw new Error("更新任務失敗");
			return { ok: true, summary: `已更新任務「${result.title ?? id}」`, task: { id: result.id, title: result.title, status: result.status } };
		},

		async scheduleDelete(input) {
			const schedule = ctx.get("schedule");
			if (schedule === undefined || schedule === null) throw new Error("排程服務不存在");
			const id = String(input?.id ?? "");
			if (id === "") throw new Error("缺少任務 id");
			const result = await schedule.edit({ id, action: "delete" });
			if (result?.code === "schedule_not_found") throw new Error(`找不到任務 ${id}`);
			if (result?.deleted !== true) throw new Error("刪除任務失敗");
			return { ok: true, summary: `已刪除任務 ${id}` };
		},

		async scheduleRun(input) {
			const schedule = ctx.get("schedule");
			if (schedule === undefined || schedule === null) throw new Error("排程服務不存在");
			const id = String(input?.id ?? "");
			if (id === "") throw new Error("缺少任務 id");
			const result = await schedule.run({ id });
			if (result?.code === "schedule_not_found") throw new Error(`找不到任務 ${id}`);
			if (result?.code === "schedule_execution_pending") return { ok: true, summary: `任務 ${id} 已有一次執行排隊或進行中` };
			return { ok: true, summary: `已立即執行任務「${result?.title ?? id}」`, task: { id, status: result?.status } };
		},

		async prefsSet(input) {
			if (domain === null) throw new Error("行事曆存儲尚未就緒");
			return serial(async () => {
				const meta = { ...domain.global.get() };
				if (input?.showUsage !== undefined) meta.showUsage = input.showUsage === true;
				if (input?.showSchedules !== undefined) meta.showSchedules = input.showSchedules === true;
				await domain.global.set(meta);
				return { ok: true, summary: "已更新偏好", prefs: prefs() };
			});
		},
	};

	// ---------------------------------------------------------------- HTTP API
	if (webServer !== undefined && webServer !== null) {
		ctx.effect(() => {
			const dispose = webServer.register({
				kind: "prefix",
				path: API_PREFIX,
				handler: (request, response) => { void answer(request, response); },
			});
			ctx.logger.info(`calendar: API on ${API_PREFIX}`);
			return dispose;
		}, `${entryId}: route`);
	}

	async function answer(request, response) {
		const send = (code, body) => {
			try {
				response.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
				response.end(request.method === "HEAD" ? undefined : JSON.stringify(body));
			} catch { /* client gone */ }
		};
		const method = String(request.method ?? "GET").toUpperCase();
		let url;
		try {
			url = new URL(request.url ?? "/", "http://placeholder.invalid");
		} catch {
			return send(400, { ok: false, error: "bad path" });
		}
		const path = url.pathname;
		if (method === "GET" && (path === `${API_PREFIX}/state` || path === `${API_PREFIX}/state/`)) {
			try {
				const result = await ops.month({
					from: url.searchParams.get("from"),
					to: url.searchParams.get("to"),
					offsetMinutes: url.searchParams.get("tz"),
				});
				return send(result.ok ? 200 : 500, result);
			} catch (error) {
				return send(500, err(error));
			}
		}
		if (method !== "POST" || path !== API_PREFIX) return send(404, { ok: false, error: "not found" });
		let body;
		try {
			body = await readJsonBody(request, 1024 * 1024);
		} catch {
			return send(400, { ok: false, error: "invalid JSON body" });
		}
		const op = String(body?.op ?? "");
		try {
			const result = await dispatch(op, body);
			return send(200, result);
		} catch (error) {
			return send(200, err(error));
		}
	}

	function readJsonBody(request, maxBytes) {
		return new Promise((resolveRead, rejectRead) => {
			const chunks = [];
			let size = 0;
			request.on("data", (chunk) => {
				size += chunk.length;
				if (size > maxBytes) {
					rejectRead(new Error("body too large"));
					request.destroy();
					return;
				}
				chunks.push(chunk);
			});
			request.on("end", () => {
				try {
					resolveRead(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
				} catch (error) {
					rejectRead(error);
				}
			});
			request.on("error", rejectRead);
		});
	}

	/** Map an op name to the shared operations table; the tool and the HTTP route dispatch through here. */
	async function dispatch(op, input) {
		switch (op) {
			case "month": return ops.month(input);
			case "event-list": return ops.eventList(input);
			case "event-add": return ops.eventAdd(input);
			case "event-update": return ops.eventUpdate(input);
			case "event-delete": return ops.eventDelete(input);
			case "usage": return ops.usage(input);
			case "schedules": return ops.schedules(input);
			case "schedule-set": return ops.scheduleSet(input);
			case "schedule-delete": return ops.scheduleDelete(input);
			case "schedule-run": return ops.scheduleRun(input);
			case "prefs-set": return ops.prefsSet(input);
			default: return { ok: false, error: `未知 op：${op}` };
		}
	}

	// ---------------------------------------------------------------- agent tool
	const TOOL_ACTIONS = [
		"month", "event-list", "event-add", "event-update", "event-delete",
		"usage", "schedules", "schedule-set", "schedule-delete", "schedule-run",
	];
	const READ_ACTIONS = new Set(["month", "event-list", "usage", "schedules"]);

	if (tools !== undefined && tools !== null) {
		ctx.effect(() => tools.register({
			name: "calendar",
			description: "管理「行事曆」插件的行程資料（與行事曆頁面同一組操作），並與 Host 自動化任務連動。手動行程（event）：event-add/event-update/event-delete 管理单次行程（title 必填 ≤200 字、notes ≤10000、color 八色之一 red/orange/yellow/green/teal/blue/purple/pink、allDay 布林、start/end 為 epoch 毫秒、end 可為 null 且必須晚於 start）；month/event-list 依區間讀取（from/to 為 epoch 毫秒，預設当月）。自動化任務（schedule，唯讀＋輕量操作）：schedules 讀取區間內任務清單、展開的 upcoming occurrence 與已執行（delivery）記錄；schedule-set 可改 title/prompt/active（暂停/恢復）；schedule-run 立即執行；schedule-delete 刪除。任務的完整編輯（時間規則、投遞目標）請使用 schedule_create/schedule 工具或自動化任務頁面。usage 彙整區間內每日 token 用量（input/output/cacheRead/cacheWrite/messages）。用 action 選擇操作。",
			parameters: {
				type: "object",
				additionalProperties: false,
				properties: {
					action: { type: "string", enum: TOOL_ACTIONS, description: "The operation to run." },
					id: { type: "string", description: "Event id (event-update/event-delete) or automation task id (schedule-set/schedule-delete/schedule-run)." },
					from: { type: "integer", description: "Window start, epoch milliseconds (month/event-list/usage/schedules; defaults to the current month start)." },
					to: { type: "integer", description: "Window end exclusive, epoch milliseconds (defaults to the current month end)." },
					data: {
						type: "object",
						description: "Operation payload. Key shapes — event-add: {title, notes?, color?, allDay?, start, end?}; event-update: {id via the id field, title?, notes?, color?, allDay?, start?, end?}; schedules/usage/month: {} (window via from/to); schedule-set: {title?, prompt?, active?}; schedule-delete/schedule-run: {} (id via the id field).",
					},
				},
				required: ["action"],
			},
			output: {
				schema: {
					type: "object",
					additionalProperties: false,
					properties: {
						ok: { type: "boolean" },
						summary: { type: "string" },
						data: { type: "string" },
					},
					required: ["ok", "summary"],
				},
				render: (_args, value) => [{ type: "text", text: value.data === undefined || value.data === "" ? value.summary : `${value.summary}\n${value.data}` }],
			},
			async execute(args) {
				const action = String(args?.action ?? "");
				const { action: _action, data, id, from, to } = args ?? {};
				const input = {
					...(data !== undefined && data !== null && typeof data === "object" ? data : {}),
					...(id === undefined ? {} : { id }),
					...(from === undefined ? {} : { from }),
					...(to === undefined ? {} : { to }),
				};
				const result = await dispatch(action, input);
				let payload;
				if (result?.ok === true) {
					if (READ_ACTIONS.has(action)) {
						const { ok: _ok, summary: _summary, ...rest } = result;
						payload = Object.keys(rest).length > 0 ? rest : undefined;
					} else {
						payload = result.event ?? result.task ?? result.prefs ?? undefined;
					}
				}
				return {
					ok: result?.ok === true,
					summary: result?.ok === true ? (result.summary ?? `完成（${action}）`) : `失敗：${result?.error ?? "未知錯誤"}`,
					...(payload === undefined ? {} : { data: JSON.stringify(payload) }),
				};
			},
		}), `${entryId}: calendar tool`);
	}

	const missing = [];
	if (storageDomain === undefined || storageDomain === null) missing.push("storageDomain");
	if (webServer === undefined || webServer === null) missing.push("webServer(UI)");
	if (tools === undefined || tools === null) missing.push("tools");
	if (ctx.get("schedule") === undefined || ctx.get("schedule") === null) missing.push("schedule(任務連動)");
	if (ctx.get("sessionController") === undefined || ctx.get("sessionController") === null || ctx.get("sessionQuery") === undefined || ctx.get("sessionQuery") === null) missing.push("sessionQuery(用量彙整)");
	ctx.logger.info(`calendar: mounted${missing.length === 0 ? "" : ` (degraded: missing ${missing.join(", ")})`} — entry "${entryId}"`);
}

export { apply, inject, DOMAIN_SPEC, EVENT_COLORS, MAX_OCCURRENCES_PER_TASK };