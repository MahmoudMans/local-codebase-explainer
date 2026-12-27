import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

function createEmptyDomRect(): DOMRect {
  if (typeof DOMRect === 'function') {
    return new DOMRect(0, 0, 0, 0);
  }
  const rect = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    toJSON() {
      return rect;
    },
  };
  return rect as DOMRect;
}

if (typeof Range !== 'undefined') {
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = function getClientRects(): DOMRectList {
      const list = {
        length: 0,
        item: () => null,
        *[Symbol.iterator]() {
          // Empty rect list for jsdom layout queries used by CodeMirror 6.
        },
      };
      return list as DOMRectList;
    };
  }
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
      return createEmptyDomRect();
    };
  }
}
