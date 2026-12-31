// Express 4 does not catch errors from async handlers by itself.
const handle = (handler) => (req, res, next) => handler(req, res).catch(next);

module.exports = { handle };
