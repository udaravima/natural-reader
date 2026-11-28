/** Words and checks for phone calls and lines, shared by the admin console's phone screens and the line managers' page. */

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Why a call ended (phone_calls.end_reason); null means it hasn't.
export const END_REASONS = {
  caller: 'caller hung up', limit: 'reached the time limit', idle: 'no one spoke', budget: "line's token budget was used up",
  busy: 'line was busy', closed: 'line was closed', error: 'something went wrong', shutdown: 'app was restarted',
};

export function lengthText(seconds) {
  if (seconds == null) return 'in progress';
  const s = Math.round(seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} m ${s % 60} s`;
}

export const WARNING = 'Anyone who calls this line hears answers drawn from this project.';

// Why the gate turns a line's callers away (the line JSON's closedReason: the gate's own offline checks, in order).
export const CLOSED_WORDS = {
  no_project: 'Closed: no project', no_access: 'Closed: no access', budget: 'Closed: token budget used up',
  model: 'Closed: model withdrawn', clips: 'Closed: sign-in prompts not recorded',
};

/** A line's profile as the screens name it. One switched off in the library is kept by the line, but a call
 * answers as the default profile (the chat skips a disabled one), so the name says so. */
export const profileLabel = (p) => (p.enabled === false ? `${p.name} (switched off: answers as the default profile)` : p.name);

/** The longest call and calls at once, as the API's limits (maxCallS 60-3600 s, maxCalls 1-20). The first problem, or null. */
export function limitsProblem(f) {
  // Minutes may have a fraction (90 s is 1.5); the API's limit is 60 to 3600 seconds.
  const seconds = Math.round(Number(f.maxCallMin) * 60);
  if (f.maxCallMin.trim() === '' || !Number.isFinite(seconds) || seconds < 60 || seconds > 3600) {
    return 'Longest call must be 1 to 60 minutes (a fraction such as 1.5 is fine).';
  }
  if (f.maxCalls.trim() === '' || !Number.isInteger(Number(f.maxCalls)) || Number(f.maxCalls) < 1 || Number(f.maxCalls) > 20) {
    return 'Calls at once must be a whole number, 1 to 20.';
  }
  return null;
}

/** Minutes to 2 decimals (100 s shows 1.67). Any whole second from 60 to 3600 survives the round trip: 2 decimals of a
 * minute is within 0.3 s, so Math.round(minutes * 60) gives the saved seconds back and a save stays clean. */
export const minutesText = (seconds) => String(Math.round((seconds / 60) * 100) / 100);
export const secondsOf = (minutes) => Math.round(Number(minutes) * 60);
