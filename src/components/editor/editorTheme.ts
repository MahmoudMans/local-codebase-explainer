import {
  HighlightStyle,
  defaultHighlightStyle,
  syntaxHighlighting,
  type TagStyle,
} from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

const DARK_TAG_COLORS: Record<string, { color: string; fontStyle?: string }> = {
  meta: { color: '#94a3b8' },
  keyword: { color: '#ff7b72' },
  'atom,bool,url,contentSeparator,labelName': { color: '#79c0ff' },
  'literal,inserted': { color: '#7ee787' },
  'string,deleted': { color: '#a5d6ff' },
  'regexp,escape,special(string)': { color: '#ffa657' },
  'definition(variableName)': { color: '#d2a8ff' },
  'local(variableName)': { color: '#e6edf3' },
  'typeName,namespace': { color: '#79c0ff' },
  className: { color: '#ffa657' },
  'special(variableName),macroName': { color: '#d2a8ff' },
  'definition(propertyName)': { color: '#79c0ff' },
  comment: { color: '#8b949e', fontStyle: 'italic' },
  invalid: { color: '#f87171' },
};

const LIGHT_TAG_COLORS: Record<string, { color: string; fontStyle?: string }> = {
  meta: { color: '#475569' },
  keyword: { color: '#b91c1c' },
  'atom,bool,url,contentSeparator,labelName': { color: '#0369a1' },
  'literal,inserted': { color: '#047857' },
  'string,deleted': { color: '#0f766e' },
  'regexp,escape,special(string)': { color: '#c2410c' },
  'definition(variableName)': { color: '#6d28d9' },
  'local(variableName)': { color: '#0f172a' },
  'typeName,namespace': { color: '#0e7490' },
  className: { color: '#b45309' },
  'special(variableName),macroName': { color: '#7e22ce' },
  'definition(propertyName)': { color: '#1d4ed8' },
  comment: { color: '#64748b', fontStyle: 'italic' },
  invalid: { color: '#dc2626' },
};

function buildDerivedHighlightStyle(theme: 'dark' | 'light'): HighlightStyle {
  const palette = theme === 'dark' ? DARK_TAG_COLORS : LIGHT_TAG_COLORS;
  const specs: TagStyle[] = defaultHighlightStyle.specs.map((spec) => {
    const key = String(spec.tag);
    const override = palette[key];
    if (!override) {
      return spec;
    }
    return {
      ...spec,
      color: override.color,
      ...(override.fontStyle ? { fontStyle: override.fontStyle } : {}),
    };
  });
  return HighlightStyle.define(specs, { themeType: theme });
}

const DARK_HIGHLIGHT_STYLE = buildDerivedHighlightStyle('dark');
const LIGHT_HIGHLIGHT_STYLE = buildDerivedHighlightStyle('light');

export function createEditorThemeExtensions(theme: 'dark' | 'light'): Extension[] {
  const isDark = theme === 'dark';

  const baseTheme = EditorView.theme(
    {
      '&': {
        height: '100%',
        width: '100%',
        maxWidth: '100%',
        minWidth: '0',
        backgroundColor: 'var(--ce-bg-canvas)',
        color: 'var(--ce-ink-primary)',
        fontFamily: 'var(--font-mono)',
        fontSize: '12.5px',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.6',
      },
      '.cm-content': {
        padding: '8px 0',
        caretColor: 'transparent',
      },
      '.cm-line': {
        padding: '0 14px 0 10px',
        borderInlineStart: '3px solid transparent',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--ce-bg-surface)',
        color: 'var(--ce-ink-secondary)',
        borderRight: '1px solid var(--ce-border-subtle)',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        minWidth: '40px',
        padding: '0 8px 0 6px',
        fontSize: '11px',
        color: 'var(--ce-ink-secondary)',
      },
      '.cm-gutter.cm-ce-markers-gutter': {
        width: '22px',
        minWidth: '22px',
      },
      '.cm-gutter.cm-ce-markers-gutter .cm-gutterElement': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 2px',
      },
      '.cm-activeLine': {
        backgroundColor: isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.04)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(15, 23, 42, 0.06)',
        color: 'var(--ce-ink-primary)',
      },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: isDark ? 'rgba(96, 165, 250, 0.28)' : 'rgba(29, 78, 216, 0.18)',
      },
      '.cm-ce-cite-verified': {
        backgroundColor: isDark ? 'rgba(52, 211, 153, 0.14)' : 'rgba(4, 120, 87, 0.11)',
        borderInlineStartColor: 'var(--ce-status-verified)',
        '--ce-pulse-color': 'var(--ce-status-verified)',
      },
      '.cm-ce-cite-repaired': {
        backgroundColor: isDark ? 'rgba(251, 191, 36, 0.16)' : 'rgba(180, 83, 9, 0.12)',
        borderInlineStartColor: 'var(--ce-status-repaired)',
        '--ce-pulse-color': 'var(--ce-status-repaired)',
      },
      '.cm-ce-cite-unverified': {
        backgroundColor: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(71, 85, 105, 0.12)',
        borderInlineStartColor: 'var(--ce-status-unverified)',
        '--ce-pulse-color': 'var(--ce-status-unverified)',
      },
      '.cm-line.cm-ce-cite-pulse': {
        position: 'relative',
        '--ce-pulse-peak': isDark ? '0.28' : '0.22',
      },
      '.cm-line.cm-ce-cite-pulse::after': {
        content: '""',
        position: 'absolute',
        inset: '0',
        pointerEvents: 'none',
        background: 'linear-gradient(90deg, var(--ce-pulse-color), transparent 72%)',
        opacity: '0',
        transformOrigin: 'left center',
        animation: 'ceCitePulse 600ms cubic-bezier(0.22, 1, 0.36, 1) 1',
      },
      '@keyframes ceCitePulse': {
        '0%': {
          opacity: 'var(--ce-pulse-peak, 0.24)',
          transform: 'scaleX(0.35)',
        },
        '35%': {
          opacity: 'var(--ce-pulse-peak, 0.24)',
          transform: 'scaleX(1)',
        },
        '100%': {
          opacity: '0',
          transform: 'scaleX(1)',
        },
      },
      '@media (prefers-reduced-motion: reduce)': {
        '.cm-line.cm-ce-cite-pulse::after': {
          animation: 'none',
          opacity: '0',
        },
      },
      '.cm-ce-marker-stack': {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2px',
      },
      '.cm-ce-finding-marker': {
        display: 'inline-block',
        width: '8px',
        height: '8px',
        borderRadius: '9999px',
        border: '1px solid var(--ce-bg-surface)',
      },
      '.cm-ce-finding-critical': {
        backgroundColor: 'var(--ce-status-critical)',
      },
      '.cm-ce-finding-high': {
        backgroundColor: 'var(--ce-status-critical)',
      },
      '.cm-ce-finding-medium': {
        backgroundColor: 'var(--ce-status-repaired)',
      },
      '.cm-ce-finding-low': {
        backgroundColor: 'var(--ce-status-unverified)',
      },
      '.cm-ce-finding-info': {
        backgroundColor: 'var(--ce-accent)',
      },
      '.cm-ce-cycle-marker': {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '10px',
        height: '10px',
        borderRadius: '2px',
        fontSize: '8px',
        lineHeight: '1',
        fontWeight: '700',
        color: 'var(--ce-status-cycle)',
        border: '1px solid var(--ce-status-cycle)',
      },
      '&.cm-focused': {
        outline: '2px solid var(--ce-accent)',
        outlineOffset: '-2px',
      },
    },
    { dark: isDark },
  );

  return [
    baseTheme,
    syntaxHighlighting(isDark ? DARK_HIGHLIGHT_STYLE : LIGHT_HIGHLIGHT_STYLE),
  ];
}
