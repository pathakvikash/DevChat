import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
// @json-render/core's peer dependency is Zod v4; DevChat's app-wide `zod` is
// pinned to v3 (used throughout src/lib/registry/*). Use the aliased v4
// copy here only, so the two majors never mix in the same schema instance.
import { z } from "zod4";
import { KNOWLEDGE_ICON_NAMES } from "./icons";

const tone = z.union([
  z.literal("blue"), z.literal("purple"), z.literal("green"),
  z.literal("amber"), z.literal("red"), z.literal("neutral"),
]).nullish();
const icon = z.enum(KNOWLEDGE_ICON_NAMES).nullish();
// Any string passes: an unknown brand is dropped by sanitizeSpec and the icon shows instead.
const brand = z.string().nullish();

export const catalog = defineCatalog(schema, {
  components: {
    Stack: {
      props: z.object({}),
      description: "A plain vertical container with no styling. Use it as the root when the answer has several blocks.",
    },
    Takeaway: {
      props: z.object({
        text: z.string(),
        label: z.string().nullish(),
        icon,
      }),
      description: "A bright closing banner for the one-sentence core takeaway.",
    },
    Chips: {
      props: z.object({
        items: z.array(z.object({ label: z.string(), tone, icon, brand })).max(8),
      }),
      description: "Icon-led language, fact or value pills near the title.",
    },
    Expandable: {
      props: z.object({
        title: z.string(),
        summary: z.string().nullish(),
        tone,
        defaultOpen: z.boolean().nullish(),
        icon,
      }),
      description: "A tone-accented expandable detail row; put its content in children.",
    },
    Verdict: {
      props: z.object({
        answer: z.union([z.literal("yes"), z.literal("no"), z.literal("depends")]),
        headline: z.string(),
        reason: z.string(),
      }),
      description: "A big yes/no/depends answer whose reason opens on click.",
    },
    Tabs: {
      props: z.object({
        tabs: z.array(z.object({
          id: z.string(),
          label: z.string(),
        })).min(2),
      }),
      description: "A keyboard-accessible tabbed group for alternatives or stages.",
    },
    TabPanel: {
      props: z.object({
        tabId: z.string(),
      }),
      description: "A panel keyed to a Tabs tab.",
    },
    Bento: {
      props: z.object({
        columns: z.union([z.literal(2), z.literal(3)]).nullish(),
      }),
      description: "An uneven grid of related facts or comparison blocks.",
    },
    BentoCell: {
      props: z.object({
        title: z.string(),
        tone,
        span: z.union([z.literal(1), z.literal(2)]).nullish(),
        icon,
        brand,
        lead: z.string().nullish(),
      }),
      description: "A tinted bento cell with an icon, title, optional bold lead and supporting children.",
    },
    Flow: {
      props: z.object({
        steps: z.array(z.object({
          label: z.string(),
          tone,
          icon,
        })).min(2).max(6),
      }),
      description: "A compact sequence of 2-6 labelled stages joined by arrows.",
    },
    Intro: {
      props: z.object({ text: z.string() }),
      description: "A short opening paragraph with an accent bar.",
    },
    Title: {
      props: z.object({ text: z.string(), icon, brand }),
      description: "The heading at the top of a designed knowledge answer.",
    },
    Steps: {
      props: z.object({
        items: z.array(z.object({ title: z.string(), detail: z.string().nullish() })).min(1).max(8),
      }),
      description: "Numbered, connected instructions for a how-to answer.",
    },
    Image: {
      props: z.object({ src: z.string().max(2048), alt: z.string().max(300), caption: z.string().max(200).nullish() }),
      description: "An image supplied by the user or a tool, with useful alt text and an optional caption.",
    },
    Card: {
      props: z.object({
        title: z.string(),
        subtitle: z.string().nullish(),
      }),
      description: "A card container with an optional subtitle. Use to group related content.",
    },
    Heading: {
      props: z.object({
        text: z.string(),
        level: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullish(),
      }),
      description: "A heading. level 1 is largest, 3 is smallest. Defaults to 2.",
    },
    Text: {
      props: z.object({
        content: z.string(),
      }),
      description: "A paragraph of plain text.",
    },
    Button: {
      props: z.object({
        label: z.string(),
        variant: z.union([z.literal("primary"), z.literal("secondary")]).nullish(),
      }),
      description:
        "A clickable button. A Button with `\"on\": { \"press\": { \"action\": \"submit\" } }` sends the current values of the form inputs above it to the chat; bind each Input/Checkbox/Select with `{ \"$bindState\": \"/form/<field>\" }`. Do not pass params: the values are read from the inputs. Without `on.press` it is only decorative.",
    },
    List: {
      props: z.object({
        items: z.array(z.string()),
      }),
      description: "A bulleted list of short text items.",
    },
    Badge: {
      props: z.object({
        text: z.string(),
        variant: z
          .union([z.literal("default"), z.literal("success"), z.literal("warning"), z.literal("error")])
          .nullish(),
      }),
      description: "A small status label/pill, e.g. for showing a state like 'Active' or 'Failed'.",
    },
    Divider: {
      props: z.object({}),
      description: "A horizontal divider line to separate sections.",
    },
    Alert: {
      props: z.object({
        title: z.string().nullish(),
        message: z.string(),
        variant: z
          .union([z.literal("info"), z.literal("success"), z.literal("warning"), z.literal("error")])
          .nullish(),
      }),
      description: "A callout banner for important messages, warnings, or errors.",
    },
    Table: {
      props: z.object({
        headers: z.array(z.string()).nullish(),
        rows: z.array(z.array(z.string())).nullish(),
        dataArtifactId: z.string().nullish(),
        columns: z.array(z.string()).nullish(),
      }),
      description:
        "A data table. Prefer `dataArtifactId` (id of a saved data artifact), with `columns` to show only some of its columns. Use inline `headers` + `rows` (one array per row) only for a few hand-typed values.",
    },
    Link: {
      props: z.object({
        href: z.string(),
        label: z.string(),
      }),
      description: "A clickable external link, opens in a new tab. Only use for real http(s) URLs.",
    },
    AppLink: {
      props: z.object({
        appId: z.string(),
        link: z.string(),
        params: z.record(z.string(), z.string()).nullish(),
        label: z.string().nullish(),
      }),
      description:
        "A button that opens a connected app page through Orrery's sign-in handoff. Copy `appId`, `link` (a deep-link name) and `params` exactly from the app's link result; `label` is plain text (null = 'Open in <app>'). Never pass a URL: use `Link` only for real http(s) URLs.",
    },
    Input: {
      props: z.object({
        label: z.string(),
        placeholder: z.string().nullish(),
        value: z.string().nullish(),
      }),
      description:
        "A single-line text input. Bind `value` with `{ \"$bindState\": \"/path\" }` to read/write it from state.",
    },
    Checkbox: {
      props: z.object({
        label: z.string(),
        checked: z.boolean().nullish(),
      }),
      description:
        "A checkbox. Bind `checked` with `{ \"$bindState\": \"/path\" }` to read/write it from state.",
    },
    Select: {
      props: z.object({
        label: z.string(),
        options: z.array(z.string()),
        value: z.string().nullish(),
      }),
      description:
        "A dropdown select. Bind `value` with `{ \"$bindState\": \"/path\" }` to read/write it from state.",
    },
    Chart: {
      props: z.object({
        type: z.union([z.literal("bar"), z.literal("line"), z.literal("area"), z.literal("pie")]),
        title: z.string().nullish(),
        data: z
          .array(
            z.object({
              label: z.string(),
              value: z.number(),
            }),
          )
          .nullish(),
        dataArtifactId: z.string().nullish(),
        labelColumn: z.string().nullish(),
        valueColumn: z.string().nullish(),
        series: z
          .array(z.object({ name: z.string(), points: z.array(z.tuple([z.number(), z.number()])) }))
          .nullish(),
      }),
      description:
        "A chart. Use 'bar' to compare values across categories, 'line' for a trend over an ordered sequence, 'area' for a filled trend, 'pie' for parts of a whole. Prefer `dataArtifactId` (id of a saved data artifact) with `labelColumn`/`valueColumn` naming which of its columns to plot; use inline `data` only for a few hand-typed points. Keep to 3-8 points for readability. For a time axis with one or more series ('line' or 'area'), use `series` ([{name, points: [[epochMs, value], ...]}], at most 12 points in total inline) or, when a connected app's timeseries result gave you an artifact id, just `dataArtifactId`.",
    },
    CandleChart: {
      props: z.object({
        symbol: z.string().nullish(),
        interval: z.string().nullish(),
        dataArtifactId: z.string().nullish(),
        candles: z
          .array(
            z.object({
              t: z.number(),
              o: z.number(),
              h: z.number(),
              l: z.number(),
              c: z.number(),
              v: z.number().nullish(),
            }),
          )
          .nullish(),
      }),
      description:
        "An interactive candlestick (OHLC) chart with a volume histogram and crosshair. Use for market price history. Pass `dataArtifactId` when a connected app's ohlc result gave you an artifact id (symbol and interval are then read from it, so set them to null); `candles` ([{t: epochMs, o, h, l, c, v}]) only for a handful (at most 12) of hand-typed candles.",
    },
    Model3D: {
      props: z.object({
        appId: z.string(),
        file: z.string(),
        title: z.string().nullish(),
        openLink: z.string().nullish(),
        openParams: z.record(z.string(), z.string()).nullish(),
        appName: z.string().nullish(),
      }),
      description:
        "An interactive 3D viewer (drag to rotate) for an STL model produced by a connected app, with a Download STL link. `appId` is the app's id and `file` the file id from the app's model3d result, copied exactly. `openLink` is an optional deep-link name from that app's manifest for an 'Open in app' button (null to omit); when the model3d result carries `link` and `linkParams`, copy them to `openLink` and `openParams`. Never invent a file id.",
    },
    JobCard: {
      props: z.object({
        appId: z.string(),
        jobId: z.string(),
        statusTool: z.string(),
        title: z.string().nullish(),
        pollMs: z.number().nullish(),
      }),
      description:
        "Live progress for a long-running job started by a connected app. It polls the job's status, shows a progress bar, then renders the finished result itself (model, chart, table or link). Copy `appId`, `jobId` and `statusTool` exactly from the app's job result; pollMs is usually null (default 2000).",
    },
  },
  actions: {
    submit: {
      params: z.object({}),
      description: "Send the current values of the bound form inputs to the chat. Takes no params.",
    },
  },
});

export type GenerativeUiCatalog = typeof catalog;
