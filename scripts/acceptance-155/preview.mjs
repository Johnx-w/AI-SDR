import { parseArgs } from 'node:util';
import { acceptanceInputs } from './inputs.mjs';
import { materialClient, seedVideos } from './material-client.mjs';
import { startSupplierPreview, users } from './preview-fixture.mjs';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '14556' },
    samples: { type: 'string' },
    blank: { type: 'boolean' },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('请选择有效的本机端口');
const preview = await startSupplierPreview({ port });
try {
  const inputs = await acceptanceInputs(values.samples);
  if (!values.blank) {
    const client = materialClient(preview.base);
    const file = 'supplier-S-v1.xlsx';
    const source = await client.upload(
      file,
      await inputs.verify(file),
      'quote_catalog',
      inputs.manifest.supplier,
    );
    const detail = await client.map(source);
    const standard = JSON.stringify(['申报表', 7]);
    const reinforced = JSON.stringify(['申报表', 13]);
    await client.review(source, {
      action: 'edit',
      kind: 'adjustment',
      key: standard,
      ref: 'D7',
      value: '2.80',
    });
    await client.review(source, { action: 'approve', keys: [standard, reinforced] });
    for (const [range, key] of [
      ['C7', standard],
      ['B13', reinforced],
    ]) {
      const photo = detail.documents[0].extraction.figures.find((figure) => figure.range === range);
      await client.review(source, {
        action: 'picture',
        key: photo.reviewKey,
        purpose: 'main',
        keys: [key],
        allowAttachment: true,
      });
    }
    await client.api('/outreach/mailboxes/' + preview.accounts.A.id + '/reply-settings', 'PATCH', {
      replyMode: 'manual',
      autoBusinessReplies: false,
      draftPersona: '',
      knowledgeProductIds: [source.id],
    });
    await seedVideos(client, inputs);
  }
  console.log('READY', preview.base, preview.path, inputs.directory);
  console.log('验收账号', users);
} catch (error) {
  await preview.close();
  throw error;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void preview.close().then(() => process.exit(0)));
