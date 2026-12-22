import test from 'node:test';
import assert from 'node:assert/strict';
import { expandTaskOccurrences, parseWallClockTime, dayKeyInOffset, MAX_OCCURRENCES_PER_TASK } from '../index.js';

const UTC = (iso) => Date.parse(iso);
const DAY = 86_400_000;

test('parseWallClockTime accepts HH:mm and HH:mm:ss with fraction', () => {
	assert.deepEqual(parseWallClockTime('09:00'), { hour: 9, minute: 0, second: 0, millisecond: 0 });
	assert.deepEqual(parseWallClockTime('09:30:15'), { hour: 9, minute: 30, second: 15, millisecond: 0 });
	assert.deepEqual(parseWallClockTime('23:59:59.5'), { hour: 23, minute: 59, second: 59, millisecond: 500 });
	assert.equal(parseWallClockTime('25:00'), null);
	assert.equal(parseWallClockTime('09:60'), null);
	assert.equal(parseWallClockTime('nope'), null);
});

test('dayKeyInOffset shifts the calendar day by the offset', () => {
	const lateEveningUtc = UTC('2026-12-22T23:30:00Z');
	assert.equal(dayKeyInOffset(lateEveningUtc, 0), '2026-12-22');
	assert.equal(dayKeyInOffset(lateEveningUtc, 480), '2026-12-23');
	assert.equal(dayKeyInOffset(lateEveningUtc, -60), '2026-12-22');
});

test('at records appear once inside the window only', () => {
	const record = { kind: 'at', scheduledAt: '2026-12-22T09:00:00.000Z' };
	const from = UTC('2026-12-01T00:00:00Z');
	const to = UTC('2027-01-01T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [UTC('2026-12-22T09:00:00.000Z')]);
	assert.equal(result.truncated, false);
	const outside = expandTaskOccurrences(record, UTC('2026-11-01T00:00:00Z'), UTC('2026-11-30T00:00:00Z'), UTC('2026-11-01T00:00:00Z'));
	assert.deepEqual(outside.occurrences, []);
});

test('past occurrences are filtered by nowMs', () => {
	const record = { kind: 'at', scheduledAt: '2026-12-22T09:00:00.000Z' };
	const from = UTC('2026-12-01T00:00:00Z');
	const to = UTC('2027-01-01T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, UTC('2026-12-23T00:00:00Z'));
	assert.deepEqual(result.occurrences, []);
});

test('every records step from their committed anchor', () => {
	const anchor = UTC('2026-12-22T08:00:00.000Z');
	const record = { kind: 'every', everySeconds: 3600, scheduledAt: new Date(anchor).toISOString() };
	const from = UTC('2026-12-22T00:00:00Z');
	const to = UTC('2026-12-22T12:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-22T08:00:00.000Z'),
		UTC('2026-12-22T09:00:00.000Z'),
		UTC('2026-12-22T10:00:00.000Z'),
		UTC('2026-12-22T11:00:00.000Z'),
	]);
});

test('daily records land on the wall-clock time in their zone', () => {
	const record = { kind: 'daily', time: '09:00:00', timeZone: 'UTC', scheduledAt: '2026-12-01T09:00:00.000Z' };
	const from = UTC('2026-12-20T00:00:00Z');
	const to = UTC('2026-12-23T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-20T09:00:00.000Z'),
		UTC('2026-12-21T09:00:00.000Z'),
		UTC('2026-12-22T09:00:00.000Z'),
	]);
});

test('daily records respect a non-UTC zone offset', () => {
	// 09:00 Asia/Taipei (UTC+8, no DST) is 01:00 UTC.
	const record = { kind: 'daily', time: '09:00:00', timeZone: 'Asia/Taipei', scheduledAt: '2026-12-20T01:00:00.000Z' };
	const from = UTC('2026-12-20T00:00:00Z');
	const to = UTC('2026-12-22T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-20T01:00:00.000Z'),
		UTC('2026-12-21T01:00:00.000Z'),
	]);
});

test('daily records keep the local wall clock across a DST transition', () => {
	// 2026-03-08 is the US spring-forward day; 09:00 local must stay 09:00 local.
	const record = { kind: 'daily', time: '09:00:00', timeZone: 'America/New_York', scheduledAt: '2026-03-07T14:00:00.000Z' };
	const from = UTC('2026-03-07T00:00:00Z');
	const to = UTC('2026-03-10T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.equal(result.occurrences.length, 3);
	for (const epoch of result.occurrences) {
		const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(epoch));
		assert.equal(parts, '09:00');
	}
	// Before DST the offset is -5h, after it is -4h.
	assert.equal(result.occurrences[0], UTC('2026-03-07T14:00:00.000Z'));
	assert.equal(result.occurrences[2], UTC('2026-03-09T13:00:00.000Z'));
});

test('weekly records hit only the listed weekdays', () => {
	// 2026-12-21 is a Monday; ISO weekdays Mon=1, Wed=3.
	const record = { kind: 'weekly', time: '18:30:00', timeZone: 'UTC', weekdays: [1, 3], scheduledAt: '2026-12-21T18:30:00.000Z' };
	const from = UTC('2026-12-20T00:00:00Z');
	const to = UTC('2026-12-28T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-21T18:30:00.000Z'),
		UTC('2026-12-23T18:30:00.000Z'),
	]);
});

test('cron records expand with the cron engine', () => {
	const record = { kind: 'cron', expression: '30 8 * * 1-5', timeZone: 'UTC', scheduledAt: '2026-12-21T08:30:00.000Z' };
	const from = UTC('2026-12-21T00:00:00Z');
	const to = UTC('2026-12-26T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-21T08:30:00.000Z'),
		UTC('2026-12-22T08:30:00.000Z'),
		UTC('2026-12-23T08:30:00.000Z'),
		UTC('2026-12-24T08:30:00.000Z'),
		UTC('2026-12-25T08:30:00.000Z'),
	]);
});

test('rrule records expand from their DTSTART anchor', () => {
	const record = {
		kind: 'rrule',
		rrule: 'DTSTART:20261221T090000Z\nRRULE:FREQ=DAILY;INTERVAL=1',
		scheduledAt: '2026-12-21T09:00:00.000Z',
	};
	const from = UTC('2026-12-21T00:00:00Z');
	const to = UTC('2026-12-24T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.deepEqual(result.occurrences, [
		UTC('2026-12-21T09:00:00.000Z'),
		UTC('2026-12-22T09:00:00.000Z'),
		UTC('2026-12-23T09:00:00.000Z'),
	]);
});

test('dense recurring tasks collapse at the cap', () => {
	const record = { kind: 'every', everySeconds: 60, scheduledAt: '2026-12-22T00:00:00.000Z' };
	const from = UTC('2026-12-22T00:00:00Z');
	const to = UTC('2027-01-01T00:00:00Z');
	const result = expandTaskOccurrences(record, from, to, from);
	assert.equal(result.occurrences.length, MAX_OCCURRENCES_PER_TASK);
	assert.equal(result.truncated, true);
});

test('malformed records degrade to no occurrences', () => {
	const from = UTC('2026-12-01T00:00:00Z');
	const to = UTC('2027-01-01T00:00:00Z');
	assert.deepEqual(expandTaskOccurrences({ kind: 'daily', time: 'bad', timeZone: 'UTC' }, from, to, from).occurrences, []);
	assert.deepEqual(expandTaskOccurrences({ kind: 'daily', time: '09:00', timeZone: 'Mars/Olympus' }, from, to, from).occurrences, []);
	assert.deepEqual(expandTaskOccurrences({ kind: 'cron', expression: 'not a cron', timeZone: 'UTC' }, from, to, from).occurrences, []);
	assert.deepEqual(expandTaskOccurrences({ kind: 'rrule', rrule: 'garbage' }, from, to, from).occurrences, []);
	assert.deepEqual(expandTaskOccurrences(undefined, from, to, from).occurrences, []);
	assert.deepEqual(expandTaskOccurrences({ kind: 'at', scheduledAt: 'not-a-date' }, from, to, from).occurrences, []);
});