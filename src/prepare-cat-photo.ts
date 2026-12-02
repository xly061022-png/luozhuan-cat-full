export async function preparePhoto(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error("请选择 20 MB 以内的照片。");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("无法打开这张照片，请试试 JPG、PNG 或 WebP 格式。");
  }
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器无法处理照片。");
    context.fillStyle = "#fff8e7";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!jpeg || jpeg.size > 1024 * 1024) throw new Error("照片处理失败，请换一张较小的照片。");
    return jpeg;
  } finally {
    bitmap.close();
  }
}
