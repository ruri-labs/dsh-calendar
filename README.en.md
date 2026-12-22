# dsh-calendar

English | [中文](./README.md)

![Calendar month view](./docs/preview.svg)

A **Calendar** plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH): an Apple Calendar style month view opened from a left-sidebar entry. Manual events live beside Host automation tasks on the same grid, with an optional per-day token-usage heat marker.

- **Month view**: a 6×7 grid, today in a filled accent circle, and a selected-day panel (right on desktop, below on narrow viewports); events render as colored chips (eight colors) and fold into "+N more" when crowded.
- **Manual events**: title, notes, all-day, start/end, color; managed from the page dialog or through the agent's `calendar` tool. Manual events are single occurrences in v1 (use automation tasks for repetition).
- **Automation task integration**: upcoming occurrences (clock mark) and delivered execution records (check mark, dashed chip) expand onto the grid; clicking a task opens a card with pause/resume, run now, delete, and one-click navigation to the Automation tasks page for full editing (timing rules and delivery targets are not rebuilt here). Occurrence expansion uses the same recurrence engine as the delivery runtime (`@deepseek-ai/dsh-util-time` Cron/RRule plus Temporal local wall-clock resolution); more than 62 occurrences for one task in one month collapse into a summary chip.
- **Daily usage marker**: toggleable; a heat dot in each cell corner shows that day's token usage (input/output/cache read/cache write folded from every session's `assistant/message` usage), with numbers on hover and a breakdown in the day panel. Usage aggregation is cached for 60 seconds.
- **Agent tool**: the `calendar` tool exposes the same operation set as the page (month/event-list/event-add/event-update/event-delete/usage/schedules/schedule-set/schedule-delete/schedule-run), so the agent can read, add and edit events and lightly operate automation tasks.

## Install

Use **Plugins** → **Add plugin** in the DSH Web UI and pick this directory (or install it as a bundle). The plugin reads the Host `schedule`, `sessionController` and `sessionQuery` services; when one is missing the matching feature degrades and logs a note while the calendar and manual events keep working.

## Requirements

- DSH 0.3.x (developed and verified against 0.3.0-rc.3)
- Dependencies: `@deepseek-ai/dsh-util-time`, `@js-temporal/polyfill`, `zod`

## Known limitations

- Manual events have no recurrence rules in v1.
- Executed records follow the schedule service's delivery-history retention (30 days / 200 records by default).
- Usage aggregation filters candidate sessions by list activity (capped at 250) because very long logs are expensive to read; hence the TTL cache.

## License

MIT — see [LICENSE](./LICENSE).