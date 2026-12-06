export const pagedMaterialTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const isPagedMaterial = (type) => Object.values(pagedMaterialTypes).includes(type);
export const documentLimitMiB = 50;
export const videoLimitMiB = 80;
export const materialPartBytes = 8 * 1024 ** 2;
export const videoTypes = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

export function decodeMaterialText(input, stream = false) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const little = bytes[0] === 0xff && bytes[1] === 0xfe;
  const big = bytes[0] === 0xfe && bytes[1] === 0xff;
  try {
    const text = new TextDecoder(little ? 'utf-16le' : big ? 'utf-16be' : 'utf-8', {
      fatal: true,
    }).decode(bytes, { stream });
    if (!text.includes('\0')) return text;
  } catch {}
  throw Object.assign(new Error('无法完整读取此文本的编码。原件已保留，请另存为 UTF-8 后重试。'), {
    status: 422,
  });
}

export function checkMaterialSize(name, bytes) {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const video = Object.hasOwn(videoTypes, extension);
  const limit = video ? videoLimitMiB : documentLimitMiB;
  if (bytes > limit * 1024 ** 2)
    throw Object.assign(new Error(`单个${video ? '视频' : '资料文件'}不能超过 ${limit} MiB`), {
      status: 413,
    });
}
