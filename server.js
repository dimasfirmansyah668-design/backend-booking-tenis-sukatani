/**
 * Vercel entry compatibility file.
 *
 * Vercel's Express integration recognizes `app.js`, `index.js`, and `server.js`
 * as entry points. This file intentionally only exports the app (no listen,
 * no cron) so any of those entry points behaves identically on Vercel.
 * Local development/startup uses `start.js` via `npm start` / `npm run dev`.
 */
module.exports = require('./app');
