import assert from 'node:assert/strict';

export async function reviewPdfRecognition(url, init) {
  if (url.endsWith('/v1/tools/ocr')) {
    assert.ok(init.body.get('file').size > 100);
    return Response.json({ pages: [{ finish_reason: 'stop', text: 'PD-47H Width 52 mm\nWidth 65 mm' }] });
  }
  assert.ok(url.endsWith('/chat/completions'));
  const { messages } = JSON.parse(init.body);
  const [text, image] = messages[1].content;
  const blocks = JSON.parse(text.text.split('\n每条结果')[0]);
  const page = blocks.find((b) => b.text.includes('PD-47H Width 52 mm'));
  const before = blocks.find((b) => b.text.includes('PD-47H continued on next page.'));
  const parameters = image && page ? [
    { block: page.id, item: 'PD-47H', field: 'Width', value: '52 mm', quote: 'PD-47H Width 52 mm',
      uncertain: false, box: [76, 70, 474, 115],
      evidence: before ? [{block: before.id, quote: 'PD-47H continued on next page.'}] : [] },
    { block: page.id, item: '', field: 'Width', value: '65 mm', quote: 'Width 65 mm',
      uncertain: true, box: [646, 360, 813, 394] },
  ] : [];
  const pictures = image && page ? [
    {item: 'PD-47H', box: [119, 181, 446, 358]},
    {item: '', box: [649, 193, 909, 345]},
  ] : [];
  return Response.json({ choices: [{ finish_reason: 'stop',
    message: { content: JSON.stringify({parameters, pictures, warnings: []}) } }] });
}
