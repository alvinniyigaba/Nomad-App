// Features that are live for named members only while they are being
// tried out. JOURNEY_PREVIEW_USERS is a comma-separated list of usernames
// (or "*" for everyone); with it unset the journey screens are on for the
// first tester alone. The server decides — the client only reads the flag
// off its session — so a member can't switch a preview on for themselves.
const DEFAULT_JOURNEY_USERS = 'niyigaba';

export function journeyEnabled(username) {
  const list = (process.env.JOURNEY_PREVIEW_USERS ?? DEFAULT_JOURNEY_USERS)
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  return list.includes('*') || list.includes((username ?? '').trim().toLowerCase());
}

// The Nomad Money phone link (api/journey.js?resource=money). NOMAD_MONEY_USERS
// works like JOURNEY_PREVIEW_USERS; unset, only the first tester can link a phone.
const DEFAULT_MONEY_USERS = 'niyigaba';

export function moneyLinkEnabled(username) {
  const list = (process.env.NOMAD_MONEY_USERS ?? DEFAULT_MONEY_USERS)
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  return list.includes('*') || list.includes((username ?? '').trim().toLowerCase());
}

// The Dec 2026 design for the Nomad App (Home, Balance sheet, Goals, then
// Protection and Documents). DESIGN_PREVIEW_USERS works like the lists
// above; unset, only the first tester sees the new screens.
const DEFAULT_DESIGN_USERS = 'niyigaba';

export function designPreviewEnabled(username) {
  const list = (process.env.DESIGN_PREVIEW_USERS ?? DEFAULT_DESIGN_USERS)
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  return list.includes('*') || list.includes((username ?? '').trim().toLowerCase());
}
