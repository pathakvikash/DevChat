import { describe, expect, it } from "vitest";
import { catalog } from "@/lib/generativeUi/catalog";
import { boundFieldPaths, boundValues, composeUiSubmit, readableSpecFallback, sanitizeSpec, specError, specErrorInText, validateGenerativeUiSpec } from "@/lib/generativeUi/composeSubmit";
import { isSafeKnowledgeImageSrc } from "@/lib/generativeUi/imageSource";

// `catalog.data` is the definition object handed to defineCatalog, so the raw
// zod4 prop schemas are reachable without exporting them separately.
const chart = catalog.data.components.Chart.props;
const table = catalog.data.components.Table.props;

describe("generative UI catalog: knowledge components", () => {
  it.each([
    ["Takeaway", { text: "Core idea", label: null, icon: "sparkles" }],
    ["Chips", { items: [{ label: "Fast", tone: "green", icon: "rocket" }] }],
    ["Expandable", { title: "Details", summary: "More", tone: null, defaultOpen: false, icon: "info" }],
    ["Verdict", { answer: "yes", headline: "Use it", reason: "It fits." }],
    ["Tabs", { tabs: [{ id: "a", label: "One" }, { id: "b", label: "Two" }] }],
    ["Bento", { columns: 2 }],
    ["BentoCell", { title: "Cell", tone: "blue", span: 1, icon: "chart", lead: "A bold point." }],
    ["Flow", { steps: [{ label: "Train", tone: "blue", icon: "cpu" }, { label: "Deploy", tone: "green", icon: "rocket" }] }],
    ["Intro", { text: "A short opening." }],
    ["Title", { text: "A heading", icon: "book" }],
    ["Steps", { items: [{ title: "First", detail: "Do this." }, { title: "Next" }] }],
    ["Image", { src: "/images/example.png", alt: "An example", caption: "Sample image" }],
  ])("%s accepts a valid spec", (name, props) => {
    const schema = (catalog.data.components as Record<string, { props: { safeParse: (v: unknown) => { success: boolean } } }>)[String(name)].props;
    expect(schema.safeParse(props).success).toBe(true);
  });

  it("accepts omitted optional props and over-long text (cut for display later); still needs 2+ flow steps", () => {
    expect(catalog.data.components.Takeaway.props.safeParse({ text: "x".repeat(400) }).success).toBe(true);
    expect(catalog.data.components.Expandable.props.safeParse({ title: "Only a title" }).success).toBe(true);
    expect(catalog.data.components.Flow.props.safeParse({
      steps: [{ label: "Only" }],
    }).success).toBe(false);
  });

  it("enforces new image and list bounds", () => {
    expect(catalog.data.components.Image.props.safeParse({ src: "/".repeat(2049), alt: "Alt" }).success).toBe(false);
    expect(catalog.data.components.Steps.props.safeParse({ items: Array.from({ length: 9 }, (_, i) => ({ title: `Step ${i}` })) }).success).toBe(false);
    expect(catalog.data.components.Chips.props.safeParse({ items: Array.from({ length: 9 }, (_, i) => ({ label: `${i}` })) }).success).toBe(false);
  });
});

describe("generative UI icons and image sources", () => {
  it("tolerates and removes unknown icon names without weakening the schema enum", () => {
    const raw = {
      root: "main",
      elements: {
        main: { type: "Stack", children: ["chips", "cell"] },
        chips: { type: "Chips", props: { items: [{ label: "Fact", icon: "made-up" }] } },
        cell: { type: "BentoCell", props: { title: "Fact", icon: "unknown" } },
      },
    };
    expect(catalog.data.components.Title.props.safeParse({ text: "Title", icon: "made-up" }).success).toBe(false);
    expect(specError(raw)).toBeNull();
    expect(validateGenerativeUiSpec(raw)).toBe(true);
    const clean = sanitizeSpec(raw);
    expect(clean.elements!.chips.props!.items[0].icon).toBeUndefined();
    expect(clean.elements!.cell.props!.icon).toBeUndefined();
    const text = [
      '{"op":"add","path":"/root","value":"main"}',
      JSON.stringify({ op: "add", path: "/elements/main", value: { type: "Title", props: { text: "Hi", icon: "made-up" }, children: [] } }),
    ].join("\n");
    expect(specErrorInText(`\`\`\`spec\n${text}\n\`\`\``)).toBeNull();
  });

  it.each([
    ["/api/conversations/c1/artifacts/a1/image", true],
    ["/images/diagram.png", true],
    ["https://lh3.googleusercontent.com/photo", true],
    ["//evil.example/image.png", false],
    ["https://lh3.googleusercontent.com.evil.example/photo", false],
    ["http://lh3.googleusercontent.com/photo", false],
    ["https://lh3.googleusercontent.com:444/photo", false],
    ["data:image/png;base64,abc", false],
    ["https://user@lh3.googleusercontent.com/photo", false],
  ])("Image src %s is %s", (src, allowed) => {
    expect(isSafeKnowledgeImageSrc(src)).toBe(allowed);
  });
});

const nulls = {
  data: null,
  dataArtifactId: null,
  labelColumn: null,
  valueColumn: null,
  headers: null,
  rows: null,
  columns: null,
};

describe("generative UI catalog: data-driven Chart/Table", () => {
  it("Chart accepts a dataArtifactId with no inline data", () => {
    expect(
      chart.safeParse({ ...nulls, type: "bar", title: "Sales", dataArtifactId: "art_1", valueColumn: "revenue" })
        .success,
    ).toBe(true);
  });

  it("Chart still accepts inline data", () => {
    expect(
      chart.safeParse({ ...nulls, type: "pie", title: null, data: [{ label: "a", value: 1 }] }).success,
    ).toBe(true);
  });

  it("Chart still requires a chart type", () => {
    expect(chart.safeParse({ ...nulls, dataArtifactId: "art_1" }).success).toBe(false);
  });

  it("Table accepts a dataArtifactId with no inline rows", () => {
    expect(table.safeParse({ ...nulls, dataArtifactId: "art_1", columns: ["a", "b"] }).success).toBe(true);
  });

  it("Table still accepts inline headers and rows", () => {
    expect(table.safeParse({ ...nulls, headers: ["a"], rows: [["1"]] }).success).toBe(true);
  });
});

describe("generative UI spec fallback", () => {
  it("validates known components and rejects unknown or missing roots", () => {
    expect(validateGenerativeUiSpec({
      root: "take",
      elements: { take: { type: "Takeaway", props: { text: "Core idea", label: null } } },
    })).toBe(true);
    expect(validateGenerativeUiSpec({
      root: "bad",
      elements: { bad: { type: "UnknownComponent", props: {} } },
    })).toBe(false);
  });

  it("turns a spec fence into readable fallback text, never raw JSON", () => {
    const fallback = readableSpecFallback("Before\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"r\"}\n```\nAfter");
    expect(fallback).toContain("Before");
    expect(fallback).toContain("After");
    expect(fallback).toContain("could not be displayed");
    expect(fallback).not.toContain("\"op\"");
  });
});

describe("generative UI submit action", () => {
  it("is advertised in the prompt", () => {
    expect(catalog.prompt()).toContain("submit");
  });

  it("composes client-side text from values", () => {
    expect(composeUiSubmit({ name: "Ann", ok: true })).toBe("Form submitted:\nname: Ann\nok: true");
  });

  it("sanitizeSpec strips watch everywhere and keeps only a Button's press -> submit", () => {
    const spec = sanitizeSpec({
      elements: {
        i: { type: "Input", props: { value: { $bindState: "/f/a" } }, watch: { "/f/a": { action: "submit" } }, on: { press: { action: "submit" } } },
        b: { type: "Button", props: {}, watch: { "/f/a": { action: "submit" } }, on: { press: { action: "submit", params: { values: { x: "evil" } } }, change: { action: "submit" } } },
        c: { type: "Button", props: {}, on: { press: { action: "setState" } } },
      },
    });
    expect(spec.elements.i.watch).toBeUndefined();
    expect(spec.elements.i.on).toBeUndefined();
    expect(spec.elements.b.watch).toBeUndefined();
    expect(spec.elements.b.on).toEqual({ press: { action: "submit" } });
    expect(spec.elements.c.on).toBeUndefined();
  });

  it("sends only values bound by rendered inputs, read from state, never literals", () => {
    const spec = {
      root: "r",
      elements: {
        r: { type: "Stack", children: ["i", "k", "t"] },
        i: { type: "Input", props: { value: { $bindState: "/form/name" } } },
        k: { type: "Checkbox", props: { checked: { $bindState: "/form/ok" } } },
        t: { type: "Text", props: { content: { $bindState: "/form/secret" } } },
      },
    };
    const paths = boundFieldPaths(spec);
    expect(paths.sort()).toEqual(["/form/name", "/form/ok"]);
    const state = { form: { name: "Ann", ok: true, secret: "no", injected: "attacker text" } };
    expect(composeUiSubmit(boundValues(state, paths))).toBe("Form submitted:\nform.name: Ann\nform.ok: true");
    expect(composeUiSubmit(boundValues({}, paths))).toBeNull();
  });

  it("ignores inputs that are orphaned or hidden by visible: false", () => {
    const input = (p: string, extra = {}) => ({ type: "Input", props: { value: { $bindState: p } }, ...extra });
    const spec = {
      root: "r",
      elements: {
        r: { type: "Stack", children: ["shown", "hidden", "wrap"] },
        shown: input("/a"),
        hidden: input("/b", { visible: false }),
        wrap: { type: "Stack", visible: false, children: ["inner"] },
        inner: input("/c"),
        orphan: input("/d"),
      },
    };
    expect(boundFieldPaths(spec)).toEqual(["/a"]);
  });

  it("the submit action takes no params", () => {
    expect(catalog.data.actions.submit.params.safeParse({}).success).toBe(true);
    expect(catalog.prompt()).not.toContain('"values"');
  });

  it("caps values and total, rejects non-objects", () => {
    expect(composeUiSubmit({ a: "x".repeat(5000) })!.length).toBeLessThan(2100);
    const big = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "y".repeat(2000)]));
    expect(composeUiSubmit(big)!.length).toBeLessThan(8200);
    expect(composeUiSubmit(null)).toBeNull();
    expect(composeUiSubmit({})).toBeNull();
    expect(composeUiSubmit(["a"])).toBeNull();
  });
});

describe("visual answers: model-written specs", () => {
  const add = (key: string, type: string, props: object, children: string[] = []) =>
    `{"op":"add","path":"/elements/${key}","value":${JSON.stringify({ type, props, children })}}`;
  const fence = (lines: string[]) => `Short intro.\n\`\`\`spec\n${lines.join("\n")}\n\`\`\`\n`;
  const rootLine = '{"op":"add","path":"/root","value":"main"}';

  // What a model writes for "what is mlflow": optional props left out, as the guide says it may.
  const mlflow = fence([
    rootLine,
    add("main", "Stack", {}, ["tk", "chips", "e1", "e2", "e3", "e4", "flow"]),
    add("tk", "Takeaway", { text: "MLflow is an open-source platform for managing the machine learning lifecycle." }),
    add("chips", "Chips", { items: [{ label: "Open source" }, { label: "Python", tone: "blue" }] }),
    ...["e1", "e2", "e3", "e4"].flatMap((k, i) => [
      add(k, "Expandable", { title: `Part ${i}`, summary: "What it does" }, [`${k}t`]),
      add(`${k}t`, "Text", { content: "Detail text for this part." }),
    ]),
    add("flow", "Flow", { steps: [{ label: "Train" }, { label: "Track" }, { label: "Deploy", tone: "green" }] }),
  ]);

  it("renders a realistic spec with omitted optional props", () => {
    expect(specErrorInText(mlflow)).toBeNull();
  });

  it("cuts over-long text for display instead of rejecting it", () => {
    const long = fence([rootLine, add("main", "Takeaway", { text: "x".repeat(400), label: "y".repeat(80) })]);
    expect(specErrorInText(long)).toBeNull();
    const spec = sanitizeSpec({ root: "main", elements: { main: { type: "Takeaway", props: { text: "x".repeat(400) } } } });
    expect(spec.elements!.main.props!.text.length).toBe(240);
    const chips = sanitizeSpec({ root: "m", elements: { m: { type: "Chips", props: { items: Array.from({ length: 12 }, (_, i) => ({ label: `c${i}` })) } } } });
    expect(chips.elements!.m.props!.items).toHaveLength(8);
  });

  it("keeps a known brand and drops an unknown one without failing the spec", () => {
    const spec = sanitizeSpec({ root: "m", elements: {
      m: { type: "Stack", props: {}, children: ["c", "t"] },
      c: { type: "Chips", props: { items: [{ label: "Python", brand: "python" }, { label: "Foo", brand: "nope" }, { label: "Bar", brand: 5 }] } },
      t: { type: "Title", props: { text: "Hi", brand: "madeup" } },
    } });
    const items = spec.elements!.c.props!.items;
    expect(items[0].brand).toBe("python");
    expect(items[1]).not.toHaveProperty("brand");
    expect(items[2]).not.toHaveProperty("brand");
    expect(spec.elements!.t.props!).not.toHaveProperty("brand");
    expect(specError(spec)).toBeNull();
  });

  it("accepts Row/Column/Grid as the plain container", () => {
    const spec = sanitizeSpec({ root: "m", elements: { m: { type: "Column", props: {}, children: [] } } });
    expect(spec.elements!.m.type).toBe("Stack");
    expect(specError(spec)).toBeNull();
  });

  it("rejects a wrong prop name with the component, field and reason", () => {
    const err = specErrorInText(fence([rootLine, add("main", "Text", { text: "hi" })]));
    expect(err).toContain('Text "main"');
    expect(err).toContain("props.content");
  });

  it("rejects an unknown component and a missing root precisely", () => {
    expect(specErrorInText(fence([rootLine, add("main", "Accordion", {})]))).toContain('unknown component "Accordion"');
    expect(specErrorInText(fence([add("main", "Takeaway", { text: "a" })]))).toContain("no root");
    expect(specErrorInText(fence([rootLine, add("other", "Takeaway", { text: "a" })]))).toContain('root "main" is not an element');
  });

  it("rejects a pretty-printed or whole-object spec: no patch lines survive", () => {
    const whole = fence([JSON.stringify({ root: "main", elements: { main: { type: "Takeaway", props: { text: "a" }, children: [] } } })]);
    expect(specErrorInText(whole)).toContain("no valid patch lines");
    expect(specErrorInText(fence(["{", '  "op": "add",', '  "path": "/root"', "}"]))).toContain("no valid patch lines");
  });

  it("has no opinion on text without a spec fence", () => {
    expect(specErrorInText("plain answer")).toBeNull();
  });

  it("uses the short fallback line", () => {
    expect(readableSpecFallback("a\n```spec\n{}\n```")).toBe("a\n\nThis visual answer could not be displayed.");
  });
});
