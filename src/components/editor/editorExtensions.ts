import {
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  type DecorationSet,
} from '@codemirror/view';
import type { PreScanFinding } from '@/types';
import type { HighlightedLineRange } from './types';

export interface GutterData {
  findings: readonly PreScanFinding[];
  isCircularMember: boolean;
}

const SEVERITY_RANK: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

export const setCitationHighlight = StateEffect.define<HighlightedLineRange | null>();
export const setCitationPulse = StateEffect.define<boolean>();
export const setGutterData = StateEffect.define<GutterData>();

function createLineCitationDecoration(
  status: string,
  pulsing: boolean,
  label?: string,
): Decoration {
  const attributes: Record<string, string> = {
    'data-citation-status': status,
  };
  if (label) {
    attributes['data-citation-label'] = label;
    attributes.title = label;
  }
  return Decoration.line({
    class: pulsing ? `cm-ce-cite-${status} cm-ce-cite-pulse` : `cm-ce-cite-${status}`,
    attributes,
  });
}

function togglePulseOnDecorations(
  decorations: DecorationSet,
  docLength: number,
  pulsing: boolean,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  decorations.between(0, docLength, (from, _to, value) => {
    const spec = value.spec as { attributes?: Record<string, string> };
    const status = spec.attributes?.['data-citation-status'] ?? 'unverified';
    const label = spec.attributes?.['data-citation-label'];
    builder.add(from, from, createLineCitationDecoration(status, pulsing, label));
  });
  return builder.finish();
}

export const citationHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    let rangeUpdated = false;
    let nextRange: HighlightedLineRange | null = null;
    let pulseUpdate: boolean | undefined;

    for (const effect of tr.effects) {
      if (effect.is(setCitationHighlight)) {
        nextRange = effect.value;
        rangeUpdated = true;
      } else if (effect.is(setCitationPulse)) {
        pulseUpdate = effect.value;
      }
    }

    if (rangeUpdated) {
      if (!nextRange || tr.state.doc.lines === 0) {
        return Decoration.none;
      }
      const status = nextRange.status ?? 'unverified';
      const clampedStart = Math.max(1, Math.min(nextRange.startLine, tr.state.doc.lines));
      const clampedEnd = Math.max(
        clampedStart,
        Math.min(nextRange.endLine, tr.state.doc.lines),
      );
      const pulsing = pulseUpdate ?? false;
      const builder = new RangeSetBuilder<Decoration>();
      for (let lineNum = clampedStart; lineNum <= clampedEnd; lineNum += 1) {
        const line = tr.state.doc.line(lineNum);
        builder.add(
          line.from,
          line.from,
          createLineCitationDecoration(status, pulsing, nextRange.label),
        );
      }
      next = builder.finish();
    } else if (pulseUpdate !== undefined) {
      next = togglePulseOnDecorations(next, tr.state.doc.length, pulseUpdate);
    }

    return next;
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});

class LineIndicatorMarker extends GutterMarker {
  private readonly lineFindings: readonly PreScanFinding[];
  private readonly showCycleBadge: boolean;
  private readonly signature: string;

  constructor(lineFindings: readonly PreScanFinding[], showCycleBadge: boolean) {
    super();
    this.lineFindings = lineFindings;
    this.showCycleBadge = showCycleBadge;
    const findingSig = lineFindings
      .map((f) => `${f.id}:${f.ruleId}:${f.severity}:${f.message}`)
      .join('|');
    this.signature = `${showCycleBadge ? 'cyc' : 'no'}:${findingSig}`;
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof LineIndicatorMarker && other.signature === this.signature;
  }

  override toDOM(): HTMLElement {
    const stack = document.createElement('span');
    stack.className = 'cm-ce-marker-stack';

    if (this.showCycleBadge) {
      const cycleBadge = document.createElement('span');
      cycleBadge.className = 'cm-ce-cycle-marker';
      cycleBadge.textContent = 'C';
      cycleBadge.setAttribute('title', 'Circular import member');
      cycleBadge.setAttribute('aria-label', 'Circular import member');
      stack.appendChild(cycleBadge);
    }

    if (this.lineFindings.length > 0) {
      const sorted = [...this.lineFindings].sort(
        (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
      );
      const top = sorted[0];
      if (top) {
        const dot = document.createElement('span');
        dot.className = `cm-ce-finding-marker cm-ce-finding-${top.severity}`;
        const tooltip = sorted
          .map((item) => `[${item.severity.toUpperCase()}] ${item.ruleId}: ${item.message}`)
          .join('\n');
        dot.setAttribute('title', tooltip);
        dot.setAttribute('aria-label', tooltip);
        dot.setAttribute('data-finding-rule', top.ruleId);
        dot.setAttribute('data-finding-severity', top.severity);
        stack.appendChild(dot);
      }
    }

    return stack;
  }
}

function createMarkerRangeSet(
  stateDoc: { lines: number; line: (n: number) => { from: number } },
  data: GutterData,
): RangeSet<GutterMarker> {
  if (stateDoc.lines === 0) {
    return RangeSet.empty;
  }
  const findingsByLine = new Map<number, PreScanFinding[]>();
  for (const finding of data.findings) {
    const lineNum = Math.max(1, Math.min(finding.startLine, stateDoc.lines));
    const bucket = findingsByLine.get(lineNum);
    if (bucket) {
      bucket.push(finding);
    } else {
      findingsByLine.set(lineNum, [finding]);
    }
  }

  const markedLines = new Set<number>(findingsByLine.keys());
  if (data.isCircularMember) {
    markedLines.add(1);
  }
  const sortedLines = [...markedLines].sort((a, b) => a - b);
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const lineNum of sortedLines) {
    const line = stateDoc.line(lineNum);
    const lineFindings = findingsByLine.get(lineNum) ?? [];
    builder.add(
      line.from,
      line.from,
      new LineIndicatorMarker(lineFindings, data.isCircularMember && lineNum === 1),
    );
  }
  return builder.finish();
}

export const gutterMarkersField = StateField.define<RangeSet<GutterMarker>>({
  create() {
    return RangeSet.empty;
  },
  update(markers, tr) {
    let next = tr.docChanged ? markers.map(tr.changes) : markers;
    for (const effect of tr.effects) {
      if (effect.is(setGutterData)) {
        next = createMarkerRangeSet(tr.state.doc, effect.value);
      }
    }
    return next;
  },
});

export function createFindingGutterExtension(): Extension {
  return [
    gutterMarkersField,
    gutter({
      class: 'cm-ce-markers-gutter',
      markers: (view) => view.state.field(gutterMarkersField),
      initialSpacer: () => new LineIndicatorMarker([], false),
    }),
  ];
}

