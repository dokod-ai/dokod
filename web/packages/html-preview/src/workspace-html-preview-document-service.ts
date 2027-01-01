import {
  defaultTreeAdapter,
  html as parse5Html,
  parse,
  serialize,
} from "parse5";
import {
  HtmlPreviewRuntimeAdapter,
  type HtmlPreviewRuntimeDocument,
} from "./html-preview-runtime-adapter";
import { WorkspaceHtmlStaticResourceService } from "./html-static-resource-service";
import {
  injectInlineHtmlBridgeIntoDocument,
  readColorSchemeSupportFromMeta,
  setPreviewSurface,
  type InlineHtmlColorScheme,
  type InlineHtmlTheme,
} from "./inline-html-bridge";
import type {
  WorkspaceStaticResourceContext,
  WorkspaceStaticResourceResolver,
} from "./workspace-static-resource-resolver";

export interface HtmlPreviewHeadScript {
  readonly attributes: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly body: string;
}

export interface HtmlPreviewPrepareOptions {
  /** Initial appearance for templates declaring both color schemes. */
  readonly theme?: InlineHtmlTheme;
  /** Optional scripts appended at the end of `<head>` (e.g., annotation bridge). */
  readonly appendHeadScripts?: readonly HtmlPreviewHeadScript[];
}

export interface HtmlPreviewInlineOptions {
  readonly themeCss: string;
  readonly theme: InlineHtmlTheme;
}

export interface PreparedInlineHtmlDocument extends HtmlPreviewRuntimeDocument {
  readonly colorScheme: InlineHtmlColorScheme;
}

function escapeInlineScriptBody(scriptBody: string): string {
  return scriptBody
    .replace(/<\/script/giu, "<\\/script")
    .replace(/<!--/gu, "<\\!--");
}

export class HtmlPreviewDocumentService {
  constructor(
    private readonly resolver: WorkspaceStaticResourceResolver,
    private readonly runtime = new HtmlPreviewRuntimeAdapter(),
  ) {}

  async prepare(
    sourceHtml: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal,
    options?: HtmlPreviewPrepareOptions,
  ): Promise<HtmlPreviewRuntimeDocument & { readonly followTheme: boolean }> {
    signal.throwIfAborted();
    const document = parse(sourceHtml);
    const targets = await new WorkspaceHtmlStaticResourceService(
      this.resolver,
    ).rewriteDocument(document, context, signal);
    signal.throwIfAborted();
    const theme =
      readColorSchemeSupportFromMeta(targets.colorSchemeMeta) === "both"
        ? options?.theme
        : undefined;
    const template = setPreviewSurface(targets.html, "standalone", theme);
    const followTheme = template && theme !== undefined;
    const preview_id = this.runtime.injectDocument(document, targets.head, followTheme);
    if (options?.appendHeadScripts?.length) {
      const head = targets.head;
      if (head) {
        for (const scriptSpec of options.appendHeadScripts) {
          const scriptNode = defaultTreeAdapter.createElement(
            "script",
            parse5Html.NS.HTML,
            scriptSpec.attributes.map((attr) => ({
              name: attr.name,
              value: attr.value,
            })),
          );
          defaultTreeAdapter.insertText(
            scriptNode,
            escapeInlineScriptBody(scriptSpec.body),
          );
          scriptNode.parentNode = head;
          head.childNodes.push(scriptNode);
        }
      }
    }
    return { html: serialize(document), preview_id, followTheme };
  }

  async prepareInline(
    sourceHtml: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal,
    options: HtmlPreviewInlineOptions,
  ): Promise<PreparedInlineHtmlDocument> {
    signal.throwIfAborted();
    const document = parse(sourceHtml);
    const targets = await new WorkspaceHtmlStaticResourceService(
      this.resolver,
    ).rewriteDocument(document, context, signal);
    signal.throwIfAborted();
    const colorScheme = readColorSchemeSupportFromMeta(targets.colorSchemeMeta);
    const preview_id = this.runtime.injectDocument(document, targets.head);
    injectInlineHtmlBridgeIntoDocument(
      document,
      {
        themeCss: options.themeCss,
        theme: colorScheme === "both" ? options.theme : colorScheme,
      },
      targets,
    );
    return { html: serialize(document), preview_id, colorScheme };
  }
}
