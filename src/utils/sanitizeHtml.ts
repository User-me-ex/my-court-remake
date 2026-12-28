/**
 * Notes are saved as HTML. A hand-edited database or an imported backup can
 * carry HTML that the editor never made. Clean it before it goes into the page,
 * so a note cannot run a script or a handler.
 */

const ALLOWED_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'hr', 'i', 'li',
  'ol', 'p', 'pre', 's', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead',
  'tr', 'u', 'ul',
]);

/** Tags that must go away together with their content. */
const DROP_TAGS = [
  'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'form', 'input', 'button',
  'textarea', 'select', 'svg', 'math', 'template', 'noscript', 'base', 'frame', 'frameset',
  'applet', 'audio', 'video', 'source', 'track', 'canvas', 'img', 'picture',
].join(',');

const ALLOWED_ATTRS: Record<string, string[]> = {
  a: ['href', 'title'],
};

const SAFE_URL = /^(https?:|mailto:|\/|#)/i;

const keepAttribute = (tag: string, name: string, value: string): boolean => {
  const allowed = ALLOWED_ATTRS[tag];
  if (!allowed || !allowed.includes(name.toLowerCase())) return false;
  if (name.toLowerCase() === 'href') return SAFE_URL.test(value.trim());
  return true;
};

const cleanElement = (element: Element): void => {
  const tag = element.tagName.toLowerCase();
  for (const attr of Array.from(element.attributes)) {
    if (!keepAttribute(tag, attr.name, attr.value)) element.removeAttribute(attr.name);
  }
};

export const sanitizeHtml = (html: string): string => {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
  doc.body.querySelectorAll(DROP_TAGS).forEach((node) => node.remove());
  for (const element of Array.from(doc.body.querySelectorAll('*'))) {
    if (!element.isConnected) continue;
    if (!ALLOWED_TAGS.has(element.tagName.toLowerCase())) {
      element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    cleanElement(element);
  }
  return doc.body.innerHTML;
};
