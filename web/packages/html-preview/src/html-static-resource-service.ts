import { type DefaultTreeAdapterTypes } from "parse5";
import {
  WorkspaceHtmlNestedResourceService,
  WorkspaceHtmlResourceBudget,
  type WorkspaceHtmlResourceLimits,
} from "./html-nested-resource-service";
import {
  createCachedWorkspaceUrlResolver,
  hasWorkspaceRelativeSrcset,
  resolveHtmlSrcset,
} from "./html-srcset";
import {
  hasHtmlStaticResourceRules,
  htmlStaticResourceRuleFor,
} from "./html-static-resource-rules";
import {
  isWorkspaceRelativeResource,
  type WorkspaceStaticResourceContext,
  type WorkspaceStaticResourceResolver,
} from "./workspace-static-resource-resolver";

type HtmlDocument = DefaultTreeAdapterTypes.Document;
type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

export interface HtmlDocumentScanTargets {
  html: HtmlElement | null;
  head: HtmlElement | null;
  colorSchemeMeta: HtmlElement | null;
}

function isHtmlElement(node: HtmlNode): node is HtmlElement {
  return "attrs" in node && "tagName" in node;
}

function childNodesOf(node: HtmlNode): HtmlNode[] {
  if ("childNodes" in node) {
    return node.childNodes;
  }
  return [];
}

function templateContentOf(node: HtmlNode): HtmlNode[] {
  if (isHtmlElement(node) && node.tagName === "template" && "content" in node) {
    return node.content.childNodes;
  }
  return [];
}

function attributeValue(element: HtmlElement, name: string): string {
  return (
    element.attrs
      .find((attribute) => attribute.name === name)
      ?.value.trim()
      .toLowerCase() ?? ""
  );
}

async function rewriteElementAttributes(
  element: HtmlElement,
  resolveUrl: (url: string) => Promise<string>,
  nestedResources: WorkspaceHtmlNestedResourceService,
  context: WorkspaceStaticResourceContext,
  signal?: AbortSignal,
): Promise<void> {
  if (element.attrs.length === 0) {
    return;
  }
  const hasResourceRules = hasHtmlStaticResourceRules(element.tagName);
  for (const attribute of element.attrs) {
    if (
      element.tagName === "link" &&
      attribute.name === "href" &&
      attributeValue(element, "rel").split(/\s+/u).includes("stylesheet")
    ) {
      attribute.value = await nestedResources.resolveStylesheet(
        attribute.value,
        context,
        signal,
      );
      continue;
    }
    if (
      element.tagName === "script" &&
      attribute.name === "src" &&
      ["", "module", "text/javascript", "application/javascript"].includes(
        attributeValue(element, "type"),
      )
    ) {
      attribute.value = await nestedResources.resolveModule(
        attribute.value,
        context,
        signal,
      );
      continue;
    }
    if (attribute.name === "style") {
      attribute.value = await nestedResources.rewriteInlineStylesheet(
        attribute.value,
        context,
        signal,
      );
      continue;
    }
    if (!hasResourceRules) {
      continue;
    }
    const rule = htmlStaticResourceRuleFor(element.tagName, attribute.name);
    if (!rule) {
      continue;
    }

    if (rule.kind === "url") {
      if (isWorkspaceRelativeResource(attribute.value)) {
        attribute.value = await resolveUrl(attribute.value);
      }
      continue;
    }

    if (hasWorkspaceRelativeSrcset(attribute.value)) {
      attribute.value = await resolveHtmlSrcset(attribute.value, resolveUrl);
    }
  }
}

async function visitHtmlNode(
  node: HtmlNode,
  resolveUrl: (url: string) => Promise<string>,
  nestedResources: WorkspaceHtmlNestedResourceService,
  context: WorkspaceStaticResourceContext,
  targets: HtmlDocumentScanTargets,
  inTemplate: boolean,
  signal?: AbortSignal,
): Promise<void> {
  if (isHtmlElement(node)) {
    if (!inTemplate) {
      if (!targets.html && node.tagName === "html") {
        targets.html = node;
      } else if (!targets.head && node.tagName === "head") {
        targets.head = node;
      } else if (
        !targets.colorSchemeMeta &&
        node.tagName === "meta" &&
        attributeValue(node, "name") === "color-scheme"
      ) {
        targets.colorSchemeMeta = node;
      }
    }
    await rewriteElementAttributes(
      node,
      resolveUrl,
      nestedResources,
      context,
      signal,
    );
    if (node.tagName === "style") {
      for (const child of childNodesOf(node)) {
        if (child.nodeName === "#text" && "value" in child) {
          child.value = await nestedResources.rewriteInlineStylesheet(
            child.value,
            context,
            signal,
          );
        }
      }
    }
    if (
      node.tagName === "script" &&
      attributeValue(node, "type") === "module" &&
      !attributeValue(node, "src")
    ) {
      for (const child of childNodesOf(node)) {
        if (child.nodeName === "#text" && "value" in child) {
          child.value = await nestedResources.rewriteInlineModule(
            child.value,
            context,
            signal,
          );
        }
      }
    }
  }

  if ("childNodes" in node) {
    for (const child of node.childNodes) {
      await visitHtmlNode(
        child,
        resolveUrl,
        nestedResources,
        context,
        targets,
        inTemplate,
        signal,
      );
    }
  }
  const templateChildren = templateContentOf(node);
  if (templateChildren.length > 0) {
    for (const child of templateChildren) {
      await visitHtmlNode(
        child,
        resolveUrl,
        nestedResources,
        context,
        targets,
        true,
        signal,
      );
    }
  }
}

export class WorkspaceHtmlStaticResourceService {
  constructor(
    private readonly resolver: WorkspaceStaticResourceResolver,
    private readonly resourceLimits?: WorkspaceHtmlResourceLimits,
  ) {}

  async rewriteDocument(
    document: HtmlDocument,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<HtmlDocumentScanTargets> {
    signal?.throwIfAborted();
    const budget = new WorkspaceHtmlResourceBudget(this.resourceLimits);
    const nestedResources = new WorkspaceHtmlNestedResourceService(
      this.resolver,
      budget,
    );
    const directResourceResolver: WorkspaceStaticResourceResolver = {
      readText: (url, sig, max) => this.resolver.readText(url, sig, max),
      resolveResource: (url, ctx, sig) =>
        this.resolver.resolveResource(url, ctx, sig),
      resolveUrl: (url, resourceContext, resourceSignal) => {
        budget.reserveResource();
        return this.resolver.resolveUrl(url, resourceContext, resourceSignal);
      },
    };
    const targets: HtmlDocumentScanTargets = {
      html: null,
      head: null,
      colorSchemeMeta: null,
    };
    try {
      await visitHtmlNode(
        document,
        createCachedWorkspaceUrlResolver(
          directResourceResolver,
          context,
          signal,
        ),
        nestedResources,
        context,
        targets,
        false,
        signal,
      );
      signal?.throwIfAborted();
      return targets;
    } finally {
      nestedResources.dispose();
    }
  }
}
