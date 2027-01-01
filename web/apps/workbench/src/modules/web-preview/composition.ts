import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { ICompanionSidebar } from "../companion-sidebar/contract";
import { PreviewTabs } from "./application/previewTabs";
import { WebPreviewService } from "./application/webPreviewService";
import { WebsiteAnnotationsService } from "./application/annotationsService";
import { IWebsiteAnnotations, IWebPreview } from "./contract";
import { createWebsiteAnnotationsPort } from "./infrastructure/web/websiteAnnotations";

export function registerWebPreviewServices(
  registry: ServiceRegistry,
  sidebar: ICompanionSidebar,
  accountId: string,
): IWebPreview {
  const service = new WebPreviewService(
    window.location.origin,
    sidebar,
    new PreviewTabs(browserStorage(), `dokod.opened-tabs.${accountId}`),
  );
  registry.registerInstance(IWebPreview, service, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(
    IWebsiteAnnotations,
    new WebsiteAnnotationsService(createWebsiteAnnotationsPort()),
    { ownership: ServiceOwnership.Owned },
  );
  return service;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
