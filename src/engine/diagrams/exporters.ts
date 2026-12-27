import type { DiagramArtifact } from '@/types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const DISALLOWED_EXPORT_TAGS = ['script', 'iframe', 'object', 'embed'] as const;

export interface RasterizePngOptions {
  scale?: number;
  backgroundColor?: string;
}

/**
 * Produces clean raw Mermaid `.mmd` source text (no fences, no watermarks).
 */
export function exportDiagramAsMmd(artifact: DiagramArtifact): string {
  const cleaned = artifact.mermaidSource.replace(/^\s*```(?:mermaid)?\s*/i, '').replace(/```\s*$/, '').trim();
  return `${cleaned}\n`;
}

/**
 * Sanitizes SVG markup into a standalone watermark-free SVG string with explicit `xmlns`.
 */
export function exportSvgMarkup(svgString: string): string {
  const trimmed = svgString.trim();
  if (!trimmed) {
    throw new Error('Cannot export empty SVG markup');
  }

  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, 'image/svg+xml');
    const parseError = doc.querySelector('parsererror');
    const root = doc.documentElement;

    if (!parseError && root && root.tagName.toLowerCase() === 'svg') {
      if (!root.getAttribute('xmlns')) {
        root.setAttribute('xmlns', SVG_NS);
      }

      for (const tag of DISALLOWED_EXPORT_TAGS) {
        const matches = Array.from(root.querySelectorAll(tag));
        for (const node of matches) {
          node.remove();
        }
      }

      let usesXlink = false;
      const elements = [root, ...Array.from(root.querySelectorAll('*'))];
      for (const el of elements) {
        for (const attr of Array.from(el.attributes)) {
          const nameLower = attr.name.toLowerCase();
          if (nameLower.startsWith('on')) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (nameLower === 'href' || nameLower === 'xlink:href') {
            const val = attr.value.trim();
            if (/^(?:javascript|vbscript):/i.test(val) || /^data:\s*text\/html/i.test(val)) {
              el.removeAttribute(attr.name);
              continue;
            }
          }
          if (nameLower.startsWith('xlink:')) {
            usesXlink = true;
          }
        }
      }

      if (usesXlink && !root.getAttribute('xmlns:xlink')) {
        root.setAttribute('xmlns:xlink', XLINK_NS);
      }

      return new XMLSerializer().serializeToString(root);
    }
  }

  // Fallback for non-DOM environments
  let sanitized = trimmed
    .replace(/<(script|iframe|object|embed)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|vbscript:|data:\s*text\/html)[^"]*"|'\s*(?:javascript:|vbscript:|data:\s*text\/html)[^']*')/gi,
      '',
    );
  if (!/\bxmlns=/.test(sanitized)) {
    sanitized = sanitized.replace(/^<svg\b/i, `<svg xmlns="${SVG_NS}"`);
  }
  return sanitized;
}

function parseSvgDimensions(svgMarkup: string): { width: number; height: number } {
  const viewBoxMatch = /viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(
    svgMarkup,
  );
  if (viewBoxMatch?.[1] && viewBoxMatch?.[2]) {
    const w = Number.parseFloat(viewBoxMatch[1]);
    const h = Number.parseFloat(viewBoxMatch[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  const widthMatch = /\bwidth\s*=\s*["']([\d.]+)/i.exec(svgMarkup);
  const heightMatch = /\bheight\s*=\s*["']([\d.]+)/i.exec(svgMarkup);
  if (widthMatch?.[1] && heightMatch?.[1]) {
    const w = Number.parseFloat(widthMatch[1]);
    const h = Number.parseFloat(heightMatch[1]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  return { width: 1200, height: 800 };
}

/**
 * Rasterizes standalone SVG markup into a high-resolution PNG Blob via offscreen `<canvas>`.
 */
export async function rasterizeSvgToPngBlob(
  svgString: string,
  scale = 2,
  options: Omit<RasterizePngOptions, 'scale'> = {},
): Promise<Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('PNG rasterization requires a browser DOM environment');
  }

  const cleanSvg = exportSvgMarkup(svgString);
  const { width, height } = parseSvgDimensions(cleanSvg);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 2;
  const svgBlob = new Blob([cleanSvg], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = new Image();
    const loaded = await new Promise<HTMLImageElement>((resolve, reject) => {
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load SVG into image element for PNG export'));
      img.src = svgUrl;
    });

    const targetWidth = Math.max(1, Math.round(width || loaded.naturalWidth || 1200));
    const targetHeight = Math.max(1, Math.round(height || loaded.naturalHeight || 800));

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(targetWidth * safeScale);
    canvas.height = Math.round(targetHeight * safeScale);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for PNG export');
    }

    ctx.scale(safeScale, safeScale);
    if (options.backgroundColor) {
      ctx.fillStyle = options.backgroundColor;
      ctx.fillRect(0, 0, targetWidth, targetHeight);
    }
    ctx.drawImage(loaded, 0, 0, targetWidth, targetHeight);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas failed to encode PNG blob'));
      }, 'image/png');
    });

    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export function triggerDownloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

function defaultExportBaseName(artifact: DiagramArtifact): string {
  const safe = artifact.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return safe || artifact.kind;
}

export function downloadDiagramAsMmd(artifact: DiagramArtifact, filename?: string): string {
  const mmd = exportDiagramAsMmd(artifact);
  const blob = new Blob([mmd], { type: 'text/plain;charset=utf-8' });
  triggerDownloadBlob(blob, filename ?? `${defaultExportBaseName(artifact)}.mmd`);
  return mmd;
}

export function downloadSvgArtifact(
  svgString: string,
  artifact: DiagramArtifact,
  filename?: string,
): string {
  const cleanSvg = exportSvgMarkup(svgString);
  const blob = new Blob([cleanSvg], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownloadBlob(blob, filename ?? `${defaultExportBaseName(artifact)}.svg`);
  return cleanSvg;
}

export async function downloadPngArtifact(
  svgString: string,
  artifact: DiagramArtifact,
  options: RasterizePngOptions & { filename?: string } = {},
): Promise<Blob> {
  const blob = await rasterizeSvgToPngBlob(svgString, options.scale ?? 2, {
    backgroundColor: options.backgroundColor,
  });
  triggerDownloadBlob(blob, options.filename ?? `${defaultExportBaseName(artifact)}.png`);
  return blob;
}
