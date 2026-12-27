import type { Extension } from '@codemirror/state';

const JS_TS_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx']);
const PYTHON_LANGUAGES = new Set(['python']);

const JS_TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const PYTHON_EXTENSIONS = ['.py', '.pyi'];

function getLowerExtension(filePath?: string): string {
  if (!filePath) {
    return '';
  }
  const baseName = filePath.split('/').pop() ?? filePath;
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0) {
    return '';
  }
  return baseName.slice(dotIndex).toLowerCase();
}

/**
 * Dynamically imports CodeMirror language support only when a matching file is opened.
 * Returns an empty extension array cleanly for unsupported or plain text languages.
 */
export async function loadLanguageExtension(
  language: string,
  filePath?: string,
): Promise<Extension> {
  const normalizedLang = language.trim().toLowerCase();
  const ext = getLowerExtension(filePath);

  if (JS_TS_LANGUAGES.has(normalizedLang) || JS_TS_EXTENSIONS.includes(ext)) {
    const mod = await import('@codemirror/lang-javascript');
    return mod.javascript({ typescript: true, jsx: true });
  }

  if (PYTHON_LANGUAGES.has(normalizedLang) || PYTHON_EXTENSIONS.includes(ext)) {
    const mod = await import('@codemirror/lang-python');
    return mod.python();
  }

  return [];
}
