function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 512 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 });
  }
}

async function readFormOrJsonBody(req) {
  const ctype = (req.headers['content-type'] || '').toLowerCase();
  if (ctype.includes('application/json')) {
    return readJsonBody(req);
  }
  const buf = await readRawBody(req, 512 * 1024);
  if (ctype.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(buf.toString('utf8'));
    return Object.fromEntries(params.entries());
  }
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return {};
  }
}

/**
 * Lightweight multipart/form-data parser for single image upload (zero external deps).
 */
async function readMultipartFile(req, maxBytes = 2 * 1024 * 1024) {
  const ctype = req.headers['content-type'] || '';
  const match = ctype.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) {
    throw Object.assign(new Error('Missing multipart boundary'), { statusCode: 400 });
  }
  const boundary = match[1] || match[2];
  const raw = await readRawBody(req, maxBytes);
  const delimiter = Buffer.from(`--${boundary}`);
  const headerEndMarker = Buffer.from('\r\n\r\n');

  let pos = raw.indexOf(delimiter);
  while (pos !== -1) {
    const start = pos + delimiter.length;
    if (raw.subarray(start, start + 2).equals(Buffer.from('--'))) break;
    const partStart = raw.subarray(start, start + 2).equals(Buffer.from('\r\n')) ? start + 2 : start;
    const nextPos = raw.indexOf(delimiter, partStart);
    if (nextPos === -1) break;

    const part = raw.subarray(partStart, nextPos - 2); // strip trailing \r\n
    const headerEnd = part.indexOf(headerEndMarker);
    if (headerEnd !== -1) {
      const headersText = part.subarray(0, headerEnd).toString('utf8');
      const body = part.subarray(headerEnd + 4);
      const filenameMatch = headersText.match(/filename="([^"]+)"/i);
      const mimeMatch = headersText.match(/content-type:\s*([^\r\n]+)/i);
      if (filenameMatch) {
        return {
          filename: filenameMatch[1],
          mimeType: (mimeMatch ? mimeMatch[1] : 'application/octet-stream').trim().toLowerCase(),
          buffer: body
        };
      }
    }
    pos = nextPos;
  }
  throw Object.assign(new Error('No file field found in multipart payload'), { statusCode: 400 });
}

module.exports = {
  readRawBody,
  readJsonBody,
  readFormOrJsonBody,
  readMultipartFile
};
