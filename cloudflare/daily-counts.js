// Aggregated daily counters: no address, cookie or account is stored, only a number per UTC day.
export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const countDaily = (db, name) =>
  db
    .prepare(
      'INSERT INTO daily_counts(day,name,n) VALUES(?,?,1) ON CONFLICT(day,name) DO UPDATE SET n=n+1',
    )
    .bind(today(), name)
    .run();
// A visit is the homepage (or a room link) opened as a page by a browser; crawlers, previews and scripts do not send a document fetch.
export const isVisit = (request, path) =>
  request.method === 'GET' &&
  (path === '/' || /^\/r\/[A-Z2-9]{6}$/.test(path)) &&
  request.headers.get('sec-fetch-dest') === 'document' &&
  !/bot|crawl|spider|slurp|preview|headless|lighthouse/i.test(
    request.headers.get('user-agent') || '',
  );
