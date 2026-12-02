import { renderDoc, ctx2d } from './doc.js';

export async function exportTIFF(doc) {
  const composite = renderDoc(doc);
  const data = ctx2d(composite).getImageData(0, 0, doc.width, doc.height);
  return globalThis.UTIF.encodeImage(data.data, doc.width, doc.height);
}

export async function importTIFF(arrayBuffer, makeCanvas) {
  const ifds = globalThis.UTIF.decode(arrayBuffer);
  if (!ifds.length) throw new Error('TIFF sin páginas');
  globalThis.UTIF.decodeImage(arrayBuffer, ifds[0]);
  const rgba = globalThis.UTIF.toRGBA8(ifds[0]);
  const canvas = makeCanvas(ifds[0].width, ifds[0].height);
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), canvas.width, canvas.height), 0, 0);
  return { width: canvas.width, height: canvas.height, canvas };
}

export async function exportPDF(doc) {
  const { PDFDocument } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([doc.width, doc.height]);
  const composite = renderDoc(doc);
  const blob = await new Promise(resolve => composite.toBlob(resolve, 'image/png'));
  const bytes = await blob.arrayBuffer();
  const image = await pdf.embedPng(bytes);
  page.drawImage(image, { x: 0, y: 0, width: doc.width, height: doc.height });
  return pdf.save();
}
