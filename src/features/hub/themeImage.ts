// Re-encode local bitmaps so metadata, source paths and active formats never enter the theme.
export async function themeImage(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error('请选择 5 MB 以内的 JPG、PNG 或 WebP 图片');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw Error('图片超过 2400 万像素');
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.8, .6, .4, .25]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= 240000) return url;
    }
    throw Error('压缩后仍过大，请换一张更简洁的图片');
  } finally { bitmap.close(); }
}

export async function verifyBackground(url: string) {
  if (!url) return;
  const img = new Image();
  img.src = url;
  await img.decode();
  if (Math.max(img.naturalWidth, img.naturalHeight) > 1280) throw Error('背景长边不能超过 1280 像素');
}
