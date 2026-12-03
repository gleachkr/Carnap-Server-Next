/**
 * The content document's own two scripts, split out of `content-document.tsx`
 * so {@link ./script-assets} can build a file from them without importing the
 * module that renders the markup. See `layout-scripts.ts` for the same split.
 *
 * Both are loaded `defer`, so the JSON payloads at the end of the body are
 * parsed before either runs.
 */

/**
 * Loads the interactive component bundles a document actually uses: one ES
 * module per asset id from `/assets/components/<assetId>.js`, each of which
 * self-registers its custom element, which then upgrades the matching tags the
 * server rendered. Relative so it resolves for both a real document route and
 * the editor's `srcdoc` preview (which inherits the parent's base URL).
 */
const COMPONENT_LOADER_SCRIPT = `
(() => {
  const source = document.querySelector("[data-carnap-component-assets]");
  if (source === null) {
    return;
  }

  let assetIds;
  try {
    assetIds = JSON.parse(source.textContent || "[]");
  } catch (_error) {
    return;
  }

  if (!Array.isArray(assetIds)) {
    return;
  }

  for (const assetId of assetIds) {
    if (typeof assetId !== "string" || assetId.length === 0) {
      continue;
    }

    const script = document.createElement("script");
    script.type = "module";
    script.src = "/assets/components/" + encodeURIComponent(assetId) + ".js";
    document.head.appendChild(script);
  }
})();
`;

const CONTENT_RESIZE_SCRIPT = `
(() => {
  if (window.parent === window) {
    return;
  }

  const post = () => {
    // The document's own height, not the root's scrollHeight: that is never
    // less than the viewport, which here is the frame, so a frame could grow
    // to fit its document but never shrink to it — a short lesson kept the
    // frame's fallback height, and a disclosure closed inside a long one
    // left the space it had opened.
    //
    // targetOrigin "*" is load-bearing: a srcdoc document (the revision
    // editor preview) inherits its parent's origin but reads its own
    // location.origin as "null", so naming our origin from in here would
    // never deliver. The payload is an inert height; the parent validates
    // event.origin and event.source before acting on it.
    window.parent.postMessage(
      {
        height: Math.ceil(
          document.documentElement.getBoundingClientRect().height,
        ),
        type: "carnap:content-height",
      },
      "*",
    );
  };

  new ResizeObserver(post).observe(document.documentElement);
  window.addEventListener("load", post);
  post();
})();
`;

/**
 * Both scripts, always served together. The loader returns immediately when a
 * document has no component payload, so a document with no exercises pays for
 * one cached request and nothing else — and every content document then asks
 * for the same URL, which is what keeps it in the cache.
 */
export const CONTENT_DOCUMENT_SCRIPT = [
  COMPONENT_LOADER_SCRIPT,
  CONTENT_RESIZE_SCRIPT,
].join("\n");
