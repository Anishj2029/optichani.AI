const crypto = require("crypto");

// Browsers cannot send a login header when they open the live feed. A signed-in dashboard asks
// for a ticket instead and puts it in the feed's address. Addresses end up in logs, so a ticket
// works once and only for a short time. Tickets are kept in memory, for one server process.
const LIFETIME_MS = 30 * 1000;

const tickets = new Map(); // ticket -> time it expires

function issueTicket() {
  const now = Date.now();
  for (const [ticket, expires] of tickets) if (expires <= now) tickets.delete(ticket);

  const ticket = crypto.randomBytes(32).toString("hex");
  tickets.set(ticket, now + LIFETIME_MS);
  return ticket;
}

function redeemTicket(ticket) {
  const expires = tickets.get(ticket);
  tickets.delete(ticket);
  return expires !== undefined && expires > Date.now();
}

module.exports = { issueTicket, redeemTicket, LIFETIME_MS };
