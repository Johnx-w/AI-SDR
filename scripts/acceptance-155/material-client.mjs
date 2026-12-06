import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { users } from './preview-fixture.mjs';

export function materialClient(base) {
  const headers = {
    Authorization: 'Basic ' + Buffer.from('reviewer:' + users.reviewer).toString('base64'),
  };
  async function api(path, method = 'GET', body, options = {}) {
    const response = await fetch(base + '/api/v1' + path, {
      method,
      headers: {
        ...headers,
        ...(body && {
          'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json',
        }),
        ...options,
      },
      ...(body && { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }),
    });
    assert.ok(
      response.ok,
      path + ' ' + response.status + ' ' + (response.ok ? '' : await response.text()),
    );
    return response.json();
  }
  const docPath = (material) => '/materials/' + material.id + '/document/' + material.documentId;
  const get = (material) => api('/materials/' + material.id);
  const edit = async (material, fields) =>
    api('/materials/' + material.id, 'PATCH', {
      version: (await get(material)).product.version,
      ...fields,
    });
  const review = (material, fields) =>
    edit(material, {
      quoteReview: { documentId: material.documentId, reviewer: 'reviewer', ...fields },
    });
  const upload = (name, bytes, mode, supplier) =>
    api(
      '/materials?' + new URLSearchParams({ name, mode, ...(supplier && { supplier }) }),
      'POST',
      bytes,
      { 'Idempotency-Key': randomUUID() },
    );
  async function map(material) {
    const detail = await get(material);
    const actual = detail.documents.find((doc) => doc.id === material.documentId);
    for (const region of actual.extraction.quoteRegions) {
      const input = {
        version: (await get(material)).product.version,
        region: region.id,
        mapping: region.mapping,
      };
      const { token } = await api(docPath(material) + '/quote-mapping', 'POST', input);
      await api(docPath(material) + '/quote-mapping', 'POST', { ...input, token });
    }
    return get(material);
  }
  return { api, headers, docPath, get, edit, review, upload, map };
}

export async function seedVideos(client, inputs) {
  const distinct = new Set();
  for (const [kind, name] of Object.entries(inputs.names)) {
    const video = await client.upload(name, await inputs.verify(name), 'asset_only');
    assert.ok(!distinct.has(video.id), name);
    distinct.add(video.id);
    if (kind !== 'private') await client.edit(video, { allowExternalOriginal: true });
  }
}
