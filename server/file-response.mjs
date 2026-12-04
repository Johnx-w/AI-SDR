export function sendStoredFile(request, response, file, download, readBytes) {
  const disposition = download ? 'attachment' : 'inline';
  const headers = {
    'Content-Type': file.contentType,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': disposition + "; filename*=UTF-8''" + encodeURIComponent(file.name),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  };
  const range = request.headers.range;
  let start = 0,
    end = file.size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) start = Math.max(0, file.size - Number(match[2]));
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end) {
      response.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + file.size });
      return response.end();
    }
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + file.size;
  }
  const length = end - start + 1;
  const bytes = readBytes(start + 1, length);
  response.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': length });
  return response.end(Buffer.from(bytes));
}
