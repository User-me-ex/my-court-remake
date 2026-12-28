import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const saveTranscriptAsJson = (transcript: unknown[], filename: string) => {
  if (!transcript || transcript.length === 0) return;
  const blob = new Blob([JSON.stringify(transcript, null, 2)], { type: 'application/json' });
  downloadBlob(blob, filename);
};

export const resizeImage = (file: File, maxSize = 1024, forceConvert = false): Promise<{ dataUrl: string; base64: string; mimeType: string }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      if (!e.target?.result) return reject(new Error('Could not read file.'));
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (!forceConvert && width <= maxSize && height <= maxSize) {
          const dataUrl = e.target?.result as string;
          resolve({ dataUrl, base64: dataUrl.split(',')[1], mimeType: file.type });
          return;
        }
        if (width > height) {
          if (width > maxSize) {
            height = Math.round(height * (maxSize / width));
            width = maxSize;
          }
        } else if (height > maxSize) {
          width = Math.round(width * (maxSize / height));
          height = maxSize;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('No canvas context'));
        ctx.drawImage(img, 0, 0, width, height);
        const outputMimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const resizedDataUrl = canvas.toDataURL(outputMimeType, 0.9);
        resolve({ dataUrl: resizedDataUrl, base64: resizedDataUrl.split(',')[1], mimeType: outputMimeType });
      };
      img.onerror = reject;
      img.src = e.target.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export const getFileAsBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return reject('Read error');
      resolve(reader.result.split(',')[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export const getFileAsDataUrl = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export const extractTextFromPdfWithPages = async (input: File | Uint8Array): Promise<{ text: string; pageCount: number }> => {
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  let typedArray: Uint8Array;
  if (input instanceof Uint8Array) {
    typedArray = input.slice();
  } else {
    const buffer = await input.arrayBuffer();
    typedArray = new Uint8Array(buffer);
  }
  const pdf: any = await pdfjsLib.getDocument({ data: typedArray }).promise;
  let textContent = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const text = await page.getTextContent();
    textContent += text.items.map((s: any) => s.str).join(' ');
    if (i < pdf.numPages) textContent += '\n\n[Page Break]\n\n';
  }
  return { text: textContent.trim(), pageCount: pdf.numPages };
};

export const extractTextFromPdf = async (file: File): Promise<string> => {
  const result = await extractTextFromPdfWithPages(file);
  return result.text;
};
