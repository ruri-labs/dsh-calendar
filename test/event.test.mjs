import test from 'node:test';
import assert from 'node:assert/strict';
import { eventOverlapsWindow, foldUsageEvents } from '../index.js';

const UTC = (iso) => Date.parse(iso);

test('timed events overlap windows they touch', () => {
	const event = { allDay: false, start: UTC('2026-12-22T10:00:00Z'), end: UTC('2026-12-22T11:00:00Z') };
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-22T00:00:00Z'), UTC('2026-12-23T00:00:00Z')), true);
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-22T11:00:00Z'), UTC('2026-12-23T00:00:00Z')), false);
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-21T00:00:00Z'), UTC('2026-12-22T10:00:00Z')), false);
});

test('open-ended timed events extend to their start', () => {
	const event = { allDay: false, start: UTC('2026-12-22T10:00:00Z'), end: null };
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-22T09:59:00Z'), UTC('2026-12-22T10:00:00Z')), false);
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-22T10:00:00Z'), UTC('2026-12-22T10:01:00Z')), true);
});

test('all-day events with no end cover one day', () => {
	const event = { allDay: true, start: UTC('2026-12-22T00:00:00Z'), end: null };
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-22T00:00:00Z'), UTC('2026-12-23T00:00:00Z')), true);
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-23T00:00:00Z'), UTC('2026-12-24T00:00:00Z')), false);
});

test('multi-day all-day events cover every day between', () => {
	const event = { allDay: true, start: UTC('2026-12-22T00:00:00Z'), end: UTC('2026-12-25T00:00:00Z') };
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-24T00:00:00Z'), UTC('2026-12-25T00:00:00Z')), true);
	assert.equal(eventOverlapsWindow(event, UTC('2026-12-25T00:00:00Z'), UTC('2026-12-26T00:00:00Z')), false);
});

test('usage folds per local day and skips events outside the window', () => {
	const events = [
		{ time: UTC('2026-12-22T01:00:00Z'), usage: { inputTokens: 100, outputTokens: 20 } },
		{ time: UTC('2026-12-22T23:30:00Z'), usage: { inputTokens: 50, outputTokens: 10, cacheReadTokens: 7, cacheWriteTokens: 3 } },
		{ time: UTC('2026-12-24T05:00:00Z'), usage: { inputTokens: 999, outputTokens: 999 } },
		{ time: UTC('2026-12-22T02:00:00Z'), usage: null },
	];
	const from = UTC('2026-12-22T00:00:00Z');
	const to = UTC('2026-12-23T00:00:00Z');
	const days = foldUsageEvents(events, from, to, 0);
	assert.deepEqual(days['2026-12-22'], { inputTokens: 150, outputTokens: 30, cacheReadTokens: 7, cacheWriteTokens: 3, messages: 2 });
	assert.equal(days['2026-12-24'], undefined);
});

test('usage day keys follow the provided offset', () => {
	const events = [{ time: UTC('2026-12-22T23:30:00Z'), usage: { inputTokens: 1, outputTokens: 1 } }];
	const from = UTC('2026-12-22T00:00:00Z');
	const to = UTC('2026-12-24T00:00:00Z');
	const utcDays = foldUsageEvents(events, from, to, 0);
	assert.ok(utcDays['2026-12-22'] !== undefined);
	const taipeiDays = foldUsageEvents(events, from, to, 480);
	assert.ok(taipeiDays['2026-12-23'] !== undefined);
	assert.ok(taipeiDays['2026-12-22'] === undefined);
});