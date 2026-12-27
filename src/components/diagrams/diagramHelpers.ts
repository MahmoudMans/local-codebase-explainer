import type { MermaidConfig } from 'mermaid';
import type { DiagramNodeBinding } from '@/engine/diagrams';

const MERMAID_FONT_FAMILY = '"Inter", ui-sans-serif, system-ui, sans-serif';

const LIGHT_MERMAID_CLASS_DEFS: Readonly<Record<string, string>> = {
  normalNode: 'fill:#ffffff,stroke:#94a3b8,color:#0f172a,stroke-width:1px',
  focusNode: 'fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:2.5px',
  blastNode: 'fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d,stroke-width:2px',
  cycleNode: 'fill:#fce7f3,stroke:#be185d,color:#831843,stroke-width:2px',
  typeCycleNode:
    'fill:#fef3c7,stroke:#b45309,color:#78350f,stroke-width:1.5px,stroke-dasharray: 4 3',
  storageNode: 'fill:#ccfbf1,stroke:#0f766e,color:#134e4a,stroke-width:1.5px',
  cycleCluster: 'fill:#fce7f3,stroke:#be185d,color:#831843,stroke-width:2px',
  extNode: 'fill:#f1f5f9,stroke:#64748b,color:#334155,stroke-dasharray: 4 3',
};

/**
 * Adapts known dark-default semantic `classDef` declarations in Mermaid source to
 * WCAG AA+ high-contrast light fills when rendering in Light mode.
 */
export function applyThemeToMermaidSource(source: string, theme: 'dark' | 'light'): string {
  if (theme === 'dark') {
    return source;
  }
  return source.replace(
    /^(\s*classDef\s+)([A-Za-z0-9_]+)(\s+)(.+)$/gm,
    (fullMatch, prefix: string, className: string, space: string) => {
      const lightSpec = LIGHT_MERMAID_CLASS_DEFS[className];
      return lightSpec ? `${prefix}${className}${space}${lightSpec}` : fullMatch;
    },
  );
}

/**
 * Builds a strict, rounded Mermaid configuration aligned with Wave A Dark and warm Light tokens.
 * Always keeps `securityLevel: 'strict'` and `flowchart.htmlLabels: false`.
 */
export function buildMermaidConfig(theme: 'dark' | 'light'): MermaidConfig {
  const isDark = theme === 'dark';

  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
      nodeSpacing: 44,
      rankSpacing: 52,
    },
    themeVariables: isDark
      ? {
          darkMode: true,
          background: '#090c11',
          fontFamily: MERMAID_FONT_FAMILY,
          fontSize: '12px',
          primaryColor: '#141b26',
          primaryBorderColor: '#334155',
          primaryTextColor: '#e6edf3',
          secondaryColor: '#0e131b',
          secondaryBorderColor: '#334155',
          secondaryTextColor: '#e6edf3',
          tertiaryColor: '#111827',
          tertiaryBorderColor: '#334155',
          tertiaryTextColor: '#e6edf3',
          mainBkg: '#141b26',
          nodeBkg: '#141b26',
          nodeBorder: '#334155',
          lineColor: '#60a5fa',
          textColor: '#e6edf3',
          edgeLabelBackground: '#0e131b',
          clusterBkg: '#0e131b',
          clusterBorder: '#334155',
          actorBkg: '#141b26',
          actorBorder: '#334155',
          actorTextColor: '#e6edf3',
          actorLineColor: '#334155',
          signalColor: '#60a5fa',
          signalTextColor: '#e6edf3',
          noteBkgColor: '#1e293b',
          noteBorderColor: '#475569',
          noteTextColor: '#e6edf3',
          labelBoxBkgColor: '#141b26',
          labelBoxBorderColor: '#334155',
          labelTextColor: '#e6edf3',
        }
      : {
          darkMode: false,
          background: '#f9fafb',
          fontFamily: MERMAID_FONT_FAMILY,
          fontSize: '12px',
          primaryColor: '#ffffff',
          primaryBorderColor: '#cbd5e1',
          primaryTextColor: '#0f172a',
          secondaryColor: '#f3f4f6',
          secondaryBorderColor: '#cbd5e1',
          secondaryTextColor: '#0f172a',
          tertiaryColor: '#f8fafc',
          tertiaryBorderColor: '#cbd5e1',
          tertiaryTextColor: '#0f172a',
          mainBkg: '#ffffff',
          nodeBkg: '#ffffff',
          nodeBorder: '#cbd5e1',
          lineColor: '#1d4ed8',
          textColor: '#0f172a',
          edgeLabelBackground: '#f9fafb',
          clusterBkg: '#f3f4f6',
          clusterBorder: '#cbd5e1',
          actorBkg: '#ffffff',
          actorBorder: '#cbd5e1',
          actorTextColor: '#0f172a',
          actorLineColor: '#cbd5e1',
          signalColor: '#1d4ed8',
          signalTextColor: '#0f172a',
          noteBkgColor: '#eff6ff',
          noteBorderColor: '#bfdbfe',
          noteTextColor: '#0f172a',
          labelBoxBkgColor: '#ffffff',
          labelBoxBorderColor: '#cbd5e1',
          labelTextColor: '#0f172a',
        },
  };
}

export interface NodeNeighborMap {
  upstream: Record<string, string[]>;
  downstream: Record<string, string[]>;
}

const EDGE_PATTERN =
  /^([a-zA-Z0-9_]+)\s*(?:-->|==>|-\.->|->>|-->>|\.\.>|-->\|[^|]*\||==>\|[^|]*\||-\.->\|[^|]*\||--\|>)\s*(?:\|[^|]*\|\s*)?([a-zA-Z0-9_]+)/;

/**
 * Extracts directed adjacency between known `nodeBindings` IDs from Mermaid source text
 * so clicking any rendered node highlights its exact upstream/downstream neighbors.
 */
export function computeNeighborNodeMap(
  mermaidSource: string,
  nodeBindings: Record<string, DiagramNodeBinding>,
): NodeNeighborMap {
  const knownIds = new Set(Object.keys(nodeBindings));
  const upstreamSets = new Map<string, Set<string>>();
  const downstreamSets = new Map<string, Set<string>>();

  for (const id of knownIds) {
    upstreamSets.set(id, new Set());
    downstreamSets.set(id, new Set());
  }

  for (const line of mermaidSource.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%') || trimmed.startsWith('classDef')) continue;

    // Handle arrow variants with optional inline labels cleanly
    const simpleMatch = EDGE_PATTERN.exec(trimmed);
    let fromId = simpleMatch?.[1];
    let toId = simpleMatch?.[2];

    if (!fromId || !toId) {
      const labeledMatch =
        /^([a-zA-Z0-9_]+)\s*(?:-->|==>|-\.->|--\|>|\.\.>|->>|-->>)\s*(?:\|[^|]*\|)?\s*([a-zA-Z0-9_]+)/.exec(
          trimmed,
        );
      fromId = labeledMatch?.[1];
      toId = labeledMatch?.[2];
    }

    if (!fromId || !toId || fromId === toId) continue;
    if (!knownIds.has(fromId) || !knownIds.has(toId)) continue;

    downstreamSets.get(fromId)?.add(toId);
    upstreamSets.get(toId)?.add(fromId);
  }

  const upstream: Record<string, string[]> = {};
  const downstream: Record<string, string[]> = {};
  for (const id of knownIds) {
    upstream[id] = Array.from(upstreamSets.get(id) ?? []).sort();
    downstream[id] = Array.from(downstreamSets.get(id) ?? []).sort();
  }

  return { upstream, downstream };
}

/**
 * Resolves a Mermaid SVG `<g class="node">` or sequence actor element back to a key in `nodeBindings`.
 */
export function resolveBindingIdFromElement(
  el: Element,
  nodeBindings: Record<string, DiagramNodeBinding>,
): string | null {
  const keys = Object.keys(nodeBindings);
  if (keys.length === 0) return null;

  const dataId = el.getAttribute('data-id') ?? el.getAttribute('data-node-id');
  if (dataId && Object.prototype.hasOwnProperty.call(nodeBindings, dataId)) {
    return dataId;
  }

  const elementId = el.getAttribute('id') ?? '';
  if (elementId && Object.prototype.hasOwnProperty.call(nodeBindings, elementId)) {
    return elementId;
  }

  // Sort longest keys first so prefix matches never confuse overlapping slugs
  const sortedKeys = [...keys].sort((a, b) => b.length - a.length);
  const candidates = [dataId ?? '', elementId].filter(Boolean);
  for (const candidate of candidates) {
    for (const key of sortedKeys) {
      if (
        candidate === key ||
        candidate.startsWith(`flowchart-${key}-`) ||
        candidate.startsWith(`classId-${key}-`) ||
        candidate.includes(`-${key}-`) ||
        candidate.endsWith(`-${key}`) ||
        candidate.startsWith(`${key}-`)
      ) {
        return key;
      }
    }
  }

  // Sequence diagram actor fallback: match text content to binding label or file basename
  const text = (el.textContent ?? '').trim();
  if (text) {
    if (Object.prototype.hasOwnProperty.call(nodeBindings, text)) {
      return text;
    }
    const lowerText = text.toLowerCase();
    for (const key of sortedKeys) {
      const binding = nodeBindings[key];
      if (!binding) continue;
      const base = binding.label.split('/').pop()?.toLowerCase() ?? binding.label.toLowerCase();
      if (
        lowerText === binding.label.toLowerCase() ||
        (base.length >= 3 && lowerText.startsWith(`${base} (`)) ||
        lowerText === base
      ) {
        return key;
      }
    }
  }

  return null;
}

const DISALLOWED_SVG_TAGS = new Set(['script', 'iframe', 'object', 'embed']);

/**
 * Safely parses SVG markup using `DOMParser` (`image/svg+xml`), strips unsafe elements and
 * event-handler attributes, and returns an adoptable `<svg>` element (never `innerHTML`).
 */
export function parseAndSanitizeSvg(svgString: string): SVGSVGElement {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString.trim(), 'image/svg+xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Rendered SVG markup could not be parsed safely');
  }

  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') {
    throw new Error('Mermaid output did not contain an <svg> root element');
  }

  // Remove disallowed tags inside the parsed SVG tree
  for (const tag of DISALLOWED_SVG_TAGS) {
    const matches = Array.from(root.querySelectorAll(tag));
    for (const node of matches) {
      node.remove();
    }
  }

  // Strip inline event handlers and unsafe javascript:/data: HTML links
  const allElements = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of allElements) {
    for (const attr of Array.from(el.attributes)) {
      const lowerName = attr.name.toLowerCase();
      if (lowerName.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (lowerName === 'href' || lowerName === 'xlink:href') {
        const val = attr.value.trim();
        if (/^(?:javascript|vbscript):/i.test(val) || /^data:\s*text\/html/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  // Apply subtle rounded corners to rendered flowchart node rects without altering viewBox or pill radii
  const nodeRects = Array.from(root.querySelectorAll('g.node rect'));
  for (const rect of nodeRects) {
    const existingRx = Number.parseFloat(rect.getAttribute('rx') ?? '');
    if (!Number.isFinite(existingRx) || existingRx < 6) {
      rect.setAttribute('rx', '6');
    }
    const existingRy = Number.parseFloat(rect.getAttribute('ry') ?? '');
    if (!Number.isFinite(existingRy) || existingRy < 6) {
      rect.setAttribute('ry', '6');
    }
  }

  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  return root as unknown as SVGSVGElement;
}

export function extractSvgViewSize(svgEl: SVGElement): { width: number; height: number } {
  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    const w = parts[2];
    const h = parts[3];
    if (w !== undefined && h !== undefined && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  const widthAttr = Number.parseFloat(svgEl.getAttribute('width') ?? '');
  const heightAttr = Number.parseFloat(svgEl.getAttribute('height') ?? '');
  if (Number.isFinite(widthAttr) && Number.isFinite(heightAttr) && widthAttr > 0 && heightAttr > 0) {
    return { width: widthAttr, height: heightAttr };
  }

  return { width: 800, height: 500 };
}
