function base64ToUint8Array(base64Data: string): Uint8Array {
  const base64String = base64Data.includes(',')
    ? base64Data.split(',')[1]
    : base64Data;

  const binaryString = atob(base64String);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

function resolvePdfAsset(path: string): string | undefined {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(path);
  }
  return undefined;
}

export async function parsePDF(base64Data: string): Promise<string> {
  try {
    const pdfjsLib = await import('pdfjs-dist');

    // 使用扩展内本地 worker，避免 CDN / CSP 导致解析失败
    const workerSrc = resolvePdfAsset('pdf.worker.min.mjs');
    if (workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    }

    const bytes = base64ToUint8Array(base64Data);
    const cMapUrl = resolvePdfAsset('pdfjs/cmaps/');
    const standardFontDataUrl = resolvePdfAsset('pdfjs/standard_fonts/');

    const pdf = await pdfjsLib.getDocument({
      data: bytes,
      useSystemFonts: true,
      ...(cMapUrl
        ? {
            cMapUrl,
            cMapPacked: true,
          }
        : {}),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    }).promise;

    let fullText = '';

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();

      const pageText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');

      fullText += pageText + '\n';
    }

    const text = fullText.trim();
    if (!text) {
      throw new Error(
        'PDF 未提取到可识别文字。若为扫描件/图片型 PDF，请改用可复制文字的 PDF，或导出为 DOCX/TXT 后再导入。'
      );
    }

    return text;
  } catch (error) {
    console.error('PDF parsing error:', error);
    if (error instanceof Error && error.message.includes('扫描件')) {
      throw error;
    }
    throw new Error(
      error instanceof Error
        ? `Failed to parse PDF file: ${error.message}`
        : 'Failed to parse PDF file'
    );
  }
}
