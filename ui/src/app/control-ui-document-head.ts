import { inferControlUiPublicAssetPath } from "./public-assets.ts";

type ControlUiDocumentHead = {
  readonly themeColors: readonly HTMLMetaElement[];
  readonly favicons: readonly HTMLLinkElement[];
  readonly appFaviconHref?: string;
  readonly appleTouchIcon?: { readonly link: HTMLLinkElement; readonly defaultHref: string };
};

let elements: ControlUiDocumentHead = { themeColors: [], favicons: [] };

function bindControlUiDocumentHead(head: ControlUiDocumentHead): void {
  elements = head;
}

export function initializeControlUiDocumentHead(): void {
  const themeColors: HTMLMetaElement[] = [];
  for (const id of ["openclaw-theme-color-light", "openclaw-theme-color-dark"]) {
    const meta = document.getElementById(id);
    if (meta instanceof HTMLMetaElement) {
      themeColors.push(meta);
    }
  }
  const preserveIdentity = document.documentElement.hasAttribute("data-openclaw-app-identity");
  const favicons: HTMLLinkElement[] = [];
  let appFaviconHref: string | undefined;
  let appleTouchIcon: ControlUiDocumentHead["appleTouchIcon"];
  for (const [id, asset] of [
    ["openclaw-favicon-svg", "favicon.svg"],
    ["openclaw-favicon-png", "favicon-32.png"],
    ["openclaw-apple-touch-icon", "apple-touch-icon.png"],
    ["openclaw-manifest", "manifest.webmanifest"],
  ] as const) {
    const link = document.getElementById(id);
    if (link instanceof HTMLLinkElement) {
      const href = preserveIdentity ? link.href : inferControlUiPublicAssetPath(asset);
      if (!preserveIdentity) {
        link.href = href;
      }
      if (link.rel === "icon") {
        favicons.push(link);
        if (document.documentElement.hasAttribute("data-openclaw-app-icon")) {
          appFaviconHref ??= href;
        }
      } else if (asset === "apple-touch-icon.png") {
        appleTouchIcon = { link, defaultHref: href };
      }
    }
  }
  bindControlUiDocumentHead({ themeColors, favicons, appFaviconHref, appleTouchIcon });
}

export function controlUiDocumentHead(): ControlUiDocumentHead {
  return elements;
}
