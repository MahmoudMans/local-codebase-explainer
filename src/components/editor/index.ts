export { CodeReader, type CodeReaderProps } from './CodeReader';
export { CodeWorkspace, type CodeWorkspaceProps } from './CodeWorkspace';
export {
  SelectionContextMenu,
  type SelectionContextMenuProps,
} from './SelectionContextMenu';
export {
  citationHighlightField,
  createFindingGutterExtension,
  gutterMarkersField,
  setCitationHighlight,
  setCitationPulse,
  setGutterData,
  type GutterData,
} from './editorExtensions';
export { createEditorThemeExtensions } from './editorTheme';
export { loadLanguageExtension } from './languageExtension';
export {
  extractSelectionFromView,
  extractSelectionRange,
  findEnclosingSymbol,
  getSelectionRequestPayload,
} from './selectionHelpers';
export {
  CODE_SELECTION_ACTIONS,
  type CodeSelectionAction,
  type CodeSelectionMenuOption,
  type CodeSelectionRequest,
  type ExtractedSelection,
  type HighlightedLineRange,
} from './types';
