export interface PanelSuggestionTab {
  title: string;
  url: string;
}

const isGitHubDiscussion = (url: URL) =>
  url.hostname === "github.com" && /^\/[^/]+\/[^/]+\/(?:pull|issues)\/\d+(?:\/|$)/.test(url.pathname);

const isYouTubeVideo = (url: URL) =>
  (url.hostname === "youtu.be" && /^\/[^/]+/.test(url.pathname)) ||
  (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname) &&
    url.pathname === "/watch");

const isSearchPage = (url: URL) =>
  ["google.com", "www.google.com", "bing.com", "www.bing.com", "duckduckgo.com", "search.yahoo.com"].includes(url.hostname) &&
  /\/(?:search|results)\/?$/.test(url.pathname);

const isProductPage = (url: URL) =>
  /\/(?:products?|dp|gp\/product|item)\/[^/]+/i.test(url.pathname);

const isArticlePage = (url: URL) =>
  /(^|\.)docs\./i.test(url.hostname) ||
  /\/(?:docs?|articles?|blog|news|posts?)\/[^/]+/i.test(url.pathname) ||
  ["medium.com", "dev.to", "substack.com"].some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));

/** Builds page-specific prompts using only the tab's title and sanitized URL. */
export function panelSuggestions(tab: PanelSuggestionTab | null | undefined): string[] {
  if (!tab) return [];

  try {
    const url = new URL(tab.url);
    if (isGitHubDiscussion(url)) return ["Summarise this PR", "Review the changes"];
    if (isYouTubeVideo(url)) return ["Summarise this video"];
    if (isSearchPage(url)) return ["Compare the top results"];
    if (isProductPage(url)) return ["Pros and cons of this product"];
    if (isArticlePage(url)) return ["Summarise this page", "Explain the key ideas", "Make a quiz"];
  } catch {
    return ["Summarise this page", "What is this page about?", "Draft a reply"];
  }

  return ["Summarise this page", "What is this page about?", "Draft a reply"];
}
