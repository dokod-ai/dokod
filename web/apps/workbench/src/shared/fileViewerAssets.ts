import { workbenchBase } from "./workbenchBase";

const officeBase = `${workbenchBase}ooxml-convert/`;

export const fileViewerAssets = {
  assetBaseUrl: `${workbenchBase}file-viewer/`,
  officeAssets: { assetBaseUrl: officeBase, calcAssetBaseUrl: officeBase },
};
