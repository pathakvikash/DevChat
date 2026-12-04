# Gemini Nano in Chrome

Chrome's built-in model, through the Prompt API (`LanguageModel`), is one more model in the picker. It runs on the
device, inside the page: the main app and the extension side panel. Nothing goes to Orrery's server or the bridge
except the usual save of the finished turn.

## Facts (checked 2026-12)

- Stable on web pages since Chrome 148; in extensions since 138. `samplingMode` is still a web origin trial, so no
  sampling options are passed. https://developer.chrome.com/docs/ai/prompt-api, https://developer.chrome.com/docs/ai/built-in-apis
- `LanguageModel.availability(opts)` returns `unavailable | downloadable | downloading | available`. Pass the same
  options as to `create()`. https://developer.chrome.com/docs/ai/get-started
- `create()` needs a user activation while the state is `downloadable` or `downloading`. `monitor` reports
  `downloadprogress` (`loaded` 0 to 1). `signal` cancels it. Output is text only; en, ja, es, de, fr.
- `promptStreaming(text, {signal})` returns a stream of text chunks. Context is limited (`contextWindow`); overflow
  drops the oldest turns, and an oversized prompt throws `QuotaExceededError`.
- Needs desktop Chrome (Windows 10/11, macOS 13+, Linux, Chromebook Plus), 22 GB free disk, and a GPU over 4 GB VRAM
  or 16 GB RAM with 4+ cores. Not Android or iOS.
- A cross-origin frame needs `allow="language-model"` (permissions policy default is `self`).
  https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/language-model

## How it works

- Model id `chrome/gemini-nano` (`CHROME_AI_MODEL`, `src/lib/bridge/constants.ts`). It is not a bridge prefix, so the
  transport never sends it to the daemon. `isTextOnlyModel` covers it and the bridge local models: no tool parts.
- `src/lib/chromeAi.ts`: probe, entry, reasons, prompt building and `streamChromeAi` (UI message chunks, abort,
  `destroy()` in `finally`). `src/app/hooks/useChromeAi.ts`: a small store (state and download progress), probed on mount and on focus.
- Picker (`ModelSelector.tsx`): a "Chrome" source (brand `googlechrome`) joined to the list in the page. A disabled entry shows its
  reason as one line under the section header. Picking it while `downloadable` starts the download from that click.
- Send (`bridgeTransport.ts`): re-probe, throw the reason if blocked, else stream from the page. The turn is saved by
  the existing bridge save queue (`useChatTransport`, `saveBridgeTurn`), with timings but no token counts.
- Side panel: `extension/panel.html` grants `language-model` to the frame (extension 0.4.0). With an older connector the entry
  is disabled: "Update the Orrery extension to use Gemini Nano here". The `Permissions-Policy` header in `next.config.ts`
  must not name `language-model`: that would override the frame's grant.

## Limits

- Text only: no tools, images, agent mode or working folder. Only the last 12 earlier turns are sent.
- No token usage from the API, so saved turns have none.
- Chunks are treated as deltas (the spec; verify on a real Chrome 148). If a build returned the text so far, replies would repeat.
- Languages are declared as English; other supported languages work but unattested.
- Not covered: Chrome 138 to 147 on web pages (would need an extension-side bridge for `aiPrompt` with streaming).
