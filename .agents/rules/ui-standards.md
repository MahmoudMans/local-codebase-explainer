# UI & Design Standards

Follow modern web engineering & accessibility best practices (`modern-web-guidance`): semantic HTML landmarks, native keyboard interactions, proper ARIA labels/roles, focus management, reduced-motion respect, and responsive containers.

## Visual System — Precision Technical IDE
- **Dark-first + WCAG AA+ light mode:**
  - Dark default: `#0b0e14` canvas, `#11161f` panel surface, `#161c27` elevated hover/card, `#252d3d` crisp `1px` borders, `#e6edf3` primary ink, `#93a1b5` secondary ink.
  - Light mode (`.dark` removed): high-contrast neutral surface tokens meeting WCAG AA+ contrast for text and borders.
- **Density & Rhythm:** Compact IDE density, sharp `1px` structural borders, minimal border radius (`4px`–`6px`), zero drop-shadow clutter.
- **Typography:**
  - UI sans: self-hosted `@fontsource/inter`
  - Code, line numbers, metrics, tool traces: self-hosted `@fontsource/jetbrains-mono`
  - Numeric alignment: `font-variant-numeric: tabular-nums` on every metric, line number, hub score, CC count, token counter, and duration.
- **Semantic Status Colors (paired with text/icon, never color alone):**
  - Verified / connected / healthy: emerald green
  - Auto-repaired / needs review / medium: amber
  - Unverified / neutral / suppressed: slate gray
  - Critical / error / high risk: crisp red
  - Circular cycle badge: violet/rose accent
- **Keyboard Accessibility:** All interactive elements show clear visible focus rings (`focus-visible:ring-2`). Global shortcuts (`Cmd/Ctrl+K`, `Cmd/Ctrl+Shift+D`, `Cmd/Ctrl+Shift+F`, `Cmd/Ctrl+B`, `Alt+Left/Right`, `Esc`) must never hijack focus inside `<input>`, `<textarea>`, or `[contenteditable]` fields.
