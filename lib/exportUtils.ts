import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

function convertCssLabColors(value: string): string | null {
  const labPattern = /lab\(\s*([\d.+-]+)%?\s+([\d.+-]+)%?\s+([\d.+-]+)%?(?:\s*\/\s*([\d.]+%?))?\s*\)/gi;
  if (!labPattern.test(value)) return null;
  labPattern.lastIndex = 0;

  return value.replace(labPattern, (_match, lightnessValue, aValue, bValue, alphaValue) => {
    const lightness = Math.max(0, Math.min(100, Number(lightnessValue)));
    const a = Number(aValue);
    const b = Number(bValue);
    const alpha = alphaValue ? (alphaValue.endsWith('%') ? Number(alphaValue.slice(0, -1)) / 100 : Number(alphaValue)) : 1;

  // CSS Lab uses a D50 white point. Convert Lab -> XYZ D50 -> D65 -> sRGB.
  const fy = (lightness + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  const finv = (value: number) => (value ** 3 > epsilon ? value ** 3 : (116 * value - 16) / kappa);
  const x = 0.96422 * finv(fx);
  const y = 1.0 * finv(fy);
  const z = 0.82521 * finv(fz);

  const d65X =  0.9555766 * x - 0.0230393 * y + 0.0631636 * z;
  const d65Y = -0.0282895 * x + 1.0099416 * y + 0.0210077 * z;
  const d65Z =  0.0122982 * x - 0.0204830 * y + 1.3299098 * z;
  const linearR =  3.2404542 * d65X - 1.5371385 * d65Y - 0.4985314 * d65Z;
  const linearG = -0.9692660 * d65X + 1.8760108 * d65Y + 0.0415560 * d65Z;
  const linearB =  0.0556434 * d65X - 0.2040259 * d65Y + 1.0572252 * d65Z;
  const toSrgb = (channel: number) => Math.round(255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055));
  const clamp = (channel: number) => Math.max(0, Math.min(255, toSrgb(channel)));

    return `rgba(${clamp(linearR)}, ${clamp(linearG)}, ${clamp(linearB)}, ${Math.max(0, Math.min(1, alpha))})`;
  });
}

function srgbFromLinear(red: number, green: number, blue: number, alpha: number) {
  const encode = (channel: number) => Math.round(255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055));
  const clamp = (channel: number) => Math.max(0, Math.min(255, encode(channel)));
  return `rgba(${clamp(red)}, ${clamp(green)}, ${clamp(blue)}, ${Math.max(0, Math.min(1, alpha))})`;
}

function convertCssOklabColors(value: string): string | null {
  const pattern = /oklab\(\s*([\d.+-]+%?)\s+([\d.+-]+%?)\s+([\d.+-]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)/gi;
  if (!pattern.test(value)) return null;
  pattern.lastIndex = 0;

  return value.replace(pattern, (_match, lightnessValue, aValue, bValue, alphaValue) => {
    const lightness = String(lightnessValue).endsWith("%") ? Number.parseFloat(lightnessValue) / 100 : Number(lightnessValue);
    const a = String(aValue).endsWith("%") ? Number.parseFloat(aValue) * 0.004 : Number(aValue);
    const b = String(bValue).endsWith("%") ? Number.parseFloat(bValue) * 0.004 : Number(bValue);
    const alpha = alphaValue ? (String(alphaValue).endsWith("%") ? Number.parseFloat(alphaValue) / 100 : Number(alphaValue)) : 1;
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return srgbFromLinear(
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
      alpha,
    );
  });
}

function convertCssOklchColors(value: string): string | null {
  const pattern = /oklch\(\s*([\d.+-]+%?)\s+([\d.+-]+%?)\s+([\d.+-]+)(?:deg)?(?:\s*\/\s*([\d.]+%?))?\s*\)/gi;
  if (!pattern.test(value)) return null;
  pattern.lastIndex = 0;

  return value.replace(pattern, (_match, lightnessValue, chromaValue, hueValue, alphaValue) => {
    const lightness = String(lightnessValue).endsWith("%") ? Number.parseFloat(lightnessValue) / 100 : Number(lightnessValue);
    const chroma = String(chromaValue).endsWith("%") ? Number.parseFloat(chromaValue) * 0.004 : Number(chromaValue);
    const hue = (Number(hueValue) * Math.PI) / 180;
    const a = chroma * Math.cos(hue);
    const b = chroma * Math.sin(hue);
    const alpha = alphaValue ? (String(alphaValue).endsWith("%") ? Number.parseFloat(alphaValue) / 100 : Number(alphaValue)) : 1;
    return convertCssOklabColors(`oklab(${lightness} ${a} ${b} / ${alpha})`) || "transparent";
  });
}

function normalizeUnsupportedColors(document: Document, root: HTMLElement) {
  const properties = [
    'color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor',
    'borderBottomColor', 'borderLeftColor', 'outlineColor', 'textDecorationColor',
    'fill', 'stroke', 'caretColor', 'columnRuleColor', 'textShadow', 'boxShadow',
  ] as const;

  [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].forEach((element) => {
    const computed = document.defaultView?.getComputedStyle(element);
    if (!computed) return;

    properties.forEach((property) => {
      const value = computed[property];
      if (!value || !/lab\(/i.test(value)) return;
      const converted = convertCssOklabColors(value) || convertCssOklchColors(value) || convertCssLabColors(value);
      if (converted) element.style.setProperty(property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), converted);
    });
  });
}

/**
 * Renders a specific HTML element to a high-resolution Canvas.
 * Forces light mode on the cloned document and neutralizes ancestor CSS scale transforms
 * so fixed-size A4 / poster sheets always export at full crisp resolution.
 */
export const generateCanvasFromElement = async (
  element: HTMLElement,
  options?: { scale?: number; forceLightMode?: boolean }
): Promise<HTMLCanvasElement | null> => {
  const scale = options?.scale ?? 2;
  const forceLightMode = options?.forceLightMode ?? true;

  // Pre-process specific animations before capture
  const liquidBars = element.getElementsByClassName('liquid-bar');
  const originalTransitions: string[] = [];
  for (let i = 0; i < liquidBars.length; i++) {
    originalTransitions.push((liquidBars[i] as HTMLElement).style.transition);
    (liquidBars[i] as HTMLElement).style.transition = 'none';
  }

  try {
    const canvas = await html2canvas(element, {
      scale,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      onclone: (clonedDocument, clonedElement) => {
        if (forceLightMode) {
          clonedDocument.documentElement.classList.remove('dark');
          clonedDocument.documentElement.style.colorScheme = 'light';
          clonedDocument.body.classList.remove('dark');
        }

        // Remove ancestor CSS transforms (e.g. responsive preview scale wrappers)
        // so html2canvas captures the element at its exact unscaled pixel dimensions.
        let curr: HTMLElement | null = clonedElement as HTMLElement;
        while (curr && curr !== clonedDocument.body) {
          if (curr.style.transform && curr.style.transform !== 'none') {
            curr.style.transform = 'none';
          }
          if (curr.hasAttribute('data-scale-wrapper')) {
            curr.style.transform = 'none';
            curr.style.width = 'auto';
            curr.style.height = 'auto';
          }
          curr = curr.parentElement;
        }

        normalizeUnsupportedColors(clonedDocument, clonedElement as HTMLElement);
      },
    });
    return canvas;
  } catch (error) {
    console.error('Failed to generate canvas', error);
    return null;
  } finally {
    for (let i = 0; i < liquidBars.length; i++) {
      (liquidBars[i] as HTMLElement).style.transition = originalTransitions[i];
    }
  }
};

/**
 * Renders an HTML element by ID to a high-resolution Canvas.
 */
export const generateCanvasFromDOM = async (elementId: string): Promise<HTMLCanvasElement | null> => {
  const element = document.getElementById(elementId);
  if (!element) {
    console.error(`Element with id ${elementId} not found.`);
    return null;
  }
  return generateCanvasFromElement(element);
};

/**
 * Captures every `[data-print-page]` inside a container as its own full-resolution canvas.
 * Falls back to capturing the container itself if no `[data-print-page]` children are found.
 */
export const generatePageCanvasesFromDOM = async (
  containerId: string,
  options?: { scale?: number }
): Promise<HTMLCanvasElement[]> => {
  const container = document.getElementById(containerId);
  if (!container) {
    console.error(`Container with id ${containerId} not found.`);
    return [];
  }

  const pageNodes = Array.from(container.querySelectorAll<HTMLElement>('[data-print-page="true"]'));
  if (pageNodes.length === 0) {
    const single = await generateCanvasFromElement(container, { scale: options?.scale ?? 2 });
    return single ? [single] : [];
  }

  const canvases: HTMLCanvasElement[] = [];
  for (const pageEl of pageNodes) {
    const canvas = await generateCanvasFromElement(pageEl, { scale: options?.scale ?? 2 });
    if (canvas) {
      canvases.push(canvas);
    }
  }
  return canvases;
};

/**
 * Stitches multiple page canvases vertically into one continuous canvas (for PNG downloads).
 */
export const stitchCanvasesVertically = (
  canvases: HTMLCanvasElement[],
  gapPx = 28,
  bgColor = '#e2e8f0'
): HTMLCanvasElement | null => {
  if (canvases.length === 0) return null;
  if (canvases.length === 1) return canvases[0];

  const maxWidth = Math.max(...canvases.map((c) => c.width));
  const totalHeight = canvases.reduce((sum, c) => sum + c.height, 0) + gapPx * (canvases.length - 1);

  const stitched = document.createElement('canvas');
  stitched.width = maxWidth;
  stitched.height = totalHeight;
  const ctx = stitched.getContext('2d');
  if (!ctx) return canvases[0];

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, maxWidth, totalHeight);

  let y = 0;
  for (const canvas of canvases) {
    const x = Math.round((maxWidth - canvas.width) / 2);
    ctx.drawImage(canvas, x, y);
    y += canvas.height + gapPx;
  }
  return stitched;
};

/**
 * Downloads a Blob directly without re-encoding through a browser canvas.
 */
export const downloadBlob = (blob: Blob, filenameWithExt: string) => {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filenameWithExt;
  link.href = objectUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};

/**
 * Loads an image Blob (e.g. server-rendered PNG) onto a full-resolution HTMLCanvasElement
 * so existing PDF and Print pipelines render the exact same bitmap.
 */
export const loadCanvasFromImageBlob = (blob: Blob): Promise<HTMLCanvasElement> => {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 2D context tidak tersedia.'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Gagal memuat gambar PNG hasil server.'));
    };
    img.src = objectUrl;
  });
};

/**
 * Downloads a canvas as a PNG image.
 */
export const exportAsPNG = (canvas: HTMLCanvasElement, filename: string) => {
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.download = `${filename}.png`;
  link.href = dataUrl;
  link.click();
};

/**
 * Downloads a canvas as a JPEG image.
 */
export const exportAsJPEG = (canvas: HTMLCanvasElement, filename: string) => {
  const dataUrl = canvas.toDataURL('image/jpeg', 0.95); // High quality
  const link = document.createElement('a');
  link.download = `${filename}.jpg`;
  link.href = dataUrl;
  link.click();
};

/**
 * Generates and downloads a PDF from an array of canvas elements.
 */
export const exportAsPDF = (canvases: HTMLCanvasElement[], filename: string, orientation: 'portrait' | 'landscape' = 'portrait') => {
  if (canvases.length === 0) return;

  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
  });

  const a4Width = orientation === 'portrait' ? 210 : 297;
  const a4Height = orientation === 'portrait' ? 297 : 210;

  canvases.forEach((canvas, index) => {
    if (index > 0) doc.addPage();
    
    const imgData = canvas.toDataURL('image/jpeg', 0.98);
    // Calculate aspect ratio to fit into A4
    const imgProps = doc.getImageProperties(imgData);
    const pdfWidth = doc.internal.pageSize.getWidth();
    let pdfHeight = (imgProps.height * pdfWidth) / imgProps.width;
    
    // Check if it exceeds page height, adjust to fit height instead
    if (pdfHeight > a4Height) {
      pdfHeight = a4Height;
      const adjustedWidth = (imgProps.width * pdfHeight) / imgProps.height;
      // Center horizontally if scaling by height
      const xOffset = (a4Width - adjustedWidth) / 2;
      doc.addImage(imgData, 'JPEG', xOffset, 0, adjustedWidth, pdfHeight);
    } else {
      doc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
    }
  });

  doc.save(`${filename}.pdf`);
};

/**
 * Opens a print dialog rendering one or more A4 page canvases with explicit page breaks.
 * Guarantees 100% visual fidelity without browser print layout reflow.
 */
export const printCanvases = (
  canvases: HTMLCanvasElement[],
  orientation: 'portrait' | 'landscape' = 'portrait'
) => {
  if (canvases.length === 0) return;
  const dataUrls = canvases.map((c) => c.toDataURL('image/png'));
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print.');
    return;
  }

  const pageWidthMm = orientation === 'portrait' ? '210mm' : '297mm';
  const pageHeightMm = orientation === 'portrait' ? '297mm' : '210mm';

  const pagesMarkup = dataUrls
    .map(
      (url, idx) => `
      <div class="print-page${idx === dataUrls.length - 1 ? ' last-page' : ''}">
        <img src="${url}" alt="Halaman ${idx + 1}" />
      </div>
    `
    )
    .join('');

  printWindow.document.write(`
    <!doctype html>
    <html>
      <head>
        <title>Cetak Dokumen - MeteoSense</title>
        <style>
          @page { size: A4 ${orientation}; margin: 0; }
          * { box-sizing: border-box; }
          html, body {
            margin: 0;
            padding: 0;
            background: white;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .print-page {
            width: ${pageWidthMm};
            height: ${pageHeightMm};
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
            background: white;
            page-break-after: always;
            break-after: page;
          }
          .print-page.last-page {
            page-break-after: auto;
            break-after: auto;
          }
          .print-page img {
            max-width: 100%;
            max-height: 100%;
            width: auto;
            height: auto;
            object-fit: contain;
            display: block;
          }
        </style>
      </head>
      <body>
        ${pagesMarkup}
        <script>
          (function () {
            var imgs = Array.prototype.slice.call(document.querySelectorAll('img'));
            var pending = imgs.length;
            var done = false;
            function triggerPrint() {
              if (done) return;
              done = true;
              setTimeout(function () {
                window.focus();
                window.print();
                window.close();
              }, 220);
            }
            if (pending === 0) {
              triggerPrint();
              return;
            }
            imgs.forEach(function (img) {
              if (img.complete) {
                pending -= 1;
                if (pending <= 0) triggerPrint();
              } else {
                img.onload = img.onerror = function () {
                  pending -= 1;
                  if (pending <= 0) triggerPrint();
                };
              }
            });
            setTimeout(triggerPrint, 2500);
          })();
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
};

/**
 * Opens a print dialog specifically rendering a single canvas.
 */
export const printCanvas = (canvas: HTMLCanvasElement, orientation: 'portrait' | 'landscape' = 'portrait') => {
  printCanvases([canvas], orientation);
};
