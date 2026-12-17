export const normalizeLineEndings = (value: string, source: string): string => {
  if (source.includes('\r\n')) return value;
  return value.replace(/\n/g, '\r\n');
};

export function getRawHtmlByXPath(html: string, xpath: string): string | null {
  // Load lazily so JSON-only consumers/tests do not initialize jsdom.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { JSDOM } = require('jsdom') as typeof import('jsdom');
  const dom = new JSDOM(html, { includeNodeLocations: true });
  const { document } = dom.window;
  const normalizedXpath = xpath.endsWith('?') ? xpath.slice(0, -1) : xpath;
  const result = document.evaluate(normalizedXpath, document, null, dom.window.XPathResult.ANY_TYPE, null);
  const node = result.iterateNext();
  if (!node) return null;
  if (node.nodeType === dom.window.Node.ATTRIBUTE_NODE) return (node as Attr).value ?? null;
  const location = dom.nodeLocation(node as Node);
  if (location?.startOffset == null || location?.endOffset == null) return null;
  return normalizeLineEndings(html.slice(location.startOffset, location.endOffset), html);
}
