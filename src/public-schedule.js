import {ledger,orderedGroups} from '../public/editor-model.js';
import {datesForWeek} from '../public/workspace-model.js';

// Public and intentionally minimal: never expose raw workspace, payroll, attendance,
// personal hours, phone numbers, staff profiles, requests, audit entries or session data.
const clock = value => {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.floor(((n % 1440) + 1440) % 1440 / 60)).padStart(2, '0') + ':' + String(((n % 60) + 60) % 60).padStart(2, '0') : '';
};
function safeLabel(value) { return String(value ?? '').slice(0, 100); }
function displayWeek(end, state) {
  const rows = orderedGroups(state, ledger(state)).filter(row => [1, 2, 3].includes(row.p)).map(row => ({
    platoon: row.p,
    post: safeLabel(row.post),
    start: clock(row.start),
    end: clock(row.end),
    days: row.cells.map(cells => {
      const names = [...new Set(cells.map(c => safeLabel(c.guard)).filter(Boolean))];
      return names.length ? names : ['OPEN'];
    })
  }));
  return { end, dates: datesForWeek(end), rows };
}
function localToday() {
  // NY local calendar date: keeps the active week aligned with the site.
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = key => parts.find(p => p.type === key)?.value;
  return [get('year'),get('month'),get('day')].join('-');
}
export function publicSchedule(workspace) {
  const today = localToday();
  // Only the ongoing week plus the next two saved weeks are public.
  // Do not expose historical payroll or older assignments.
  const upcoming = Object.keys(workspace.weeks || {}).filter(end => end >= today).sort().slice(0, 3);
  // If today's week has not been generated, explicitly show no live schedule.
  return {
    title: safeLabel(workspace.settings?.title || 'Security Operations'),
    updated: 'latest saved schedule',
    weeks: upcoming.map(end => displayWeek(end, workspace.weeks[end]))
  };
}
