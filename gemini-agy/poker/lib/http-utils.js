async function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });
    req.on('end', () => {
      if (!body || !body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        resolve(null); // Invalid JSON
      }
    });
    req.on('error', err => reject(err));
  });
}

function sendJson(res, statusCode, data, headers = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    ...headers
  });
  res.end(JSON.stringify(data));
}

function send405(res) {
  res.writeHead(405);
  res.end();
}

module.exports = {
  parseJsonBody,
  sendJson,
  send405
};
