/**
 * Minimal HTTP helpers for independent serverless-style handlers.
 */

export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

export function sendEmpty(res, status, headers = {}) {
  res.writeHead(status, headers);
  res.end();
}

export function methodNotAllowed(res) {
  sendEmpty(res, 405);
}

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.length > 0) {
    return realIp;
  }
  return req.socket?.remoteAddress || '0.0.0.0';
}

/**
 * Wrap a handler so wrong methods get 405 empty body, and uncaught errors
 * become 500 { error }.
 */
export function withMethod(allowed, handler) {
  const methods = Array.isArray(allowed) ? allowed : [allowed];
  return async (req, res, params) => {
    if (!methods.includes(req.method)) {
      methodNotAllowed(res);
      return;
    }
    try {
      await handler(req, res, params);
    } catch (err) {
      if (err.statusCode === 400) {
        sendJson(res, 400, { error: err.message || 'Bad request' });
        return;
      }
      if (err.code === 'CONTENTION') {
        sendJson(res, 503, { error: 'Too much contention, retry later' });
        return;
      }
      console.error('[handler]', err);
      sendJson(res, 500, { error: 'Internal server error' });
    }
  };
}
