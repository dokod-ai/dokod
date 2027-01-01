import type {
  DocxRenderAltChunkBlock,
  DocxRenderContentControlBlock,
  DocxRenderCustomXmlBlock
} from "../model";

interface AltChunkProps {
  "data-alt-chunk-content-type"?: string;
  "data-alt-chunk-relationship-id"?: string;
  "data-alt-chunk-relationship-type"?: string;
  "data-alt-chunk-resolved-target"?: string;
  "data-alt-chunk-target"?: string;
  "data-alt-chunk-target-mode"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
}

interface ContentControlBlockProps {
  "data-content-control-alias"?: string;
  "data-content-control-checkbox-checked"?: string;
  "data-content-control-checkbox-default"?: string;
  "data-content-control-data-binding-custom-xml-part-path"?: string;
  "data-content-control-data-binding-store-item-id"?: string;
  "data-content-control-data-binding-xpath"?: string;
  "data-content-control-date-format"?: string;
  "data-content-control-id"?: string;
  "data-content-control-kind"?: string;
  "data-content-control-list-item-count"?: string;
  "data-content-control-lock"?: string;
  "data-content-control-placeholder-doc-part"?: string;
  "data-content-control-tag"?: string;
  "data-content-control-text-multi-line"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
  title?: string;
}

interface CustomXmlBlockProps {
  "data-custom-xml-attribute-count"?: string;
  "data-custom-xml-attribute-names"?: string;
  "data-custom-xml-element"?: string;
  "data-custom-xml-uri"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
}

function booleanString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function countString(value: number | undefined): string | undefined {
  return value ? String(value) : undefined;
}

export function altChunkProps(block: DocxRenderAltChunkBlock): AltChunkProps {
  return {
    "data-alt-chunk-content-type": block.contentType,
    "data-alt-chunk-relationship-id": block.relationshipId,
    "data-alt-chunk-relationship-type": block.relationshipType,
    "data-alt-chunk-resolved-target": block.resolvedTarget,
    "data-alt-chunk-target": block.resolvedTarget ?? block.target,
    "data-alt-chunk-target-mode": block.targetMode,
    "data-source-node-path": block.source?.nodePath,
    "data-source-package-path": block.source?.packagePath
  };
}

export function contentControlBlockProps(
  block: DocxRenderContentControlBlock
): ContentControlBlockProps {
  return {
    "data-content-control-alias": block.metadata.alias,
    "data-content-control-checkbox-checked": booleanString(
      block.metadata.checkboxChecked
    ),
    "data-content-control-checkbox-default": booleanString(
      block.metadata.checkboxDefault
    ),
    "data-content-control-data-binding-custom-xml-part-path":
      block.metadata.dataBindingCustomXmlPartPath,
    "data-content-control-data-binding-store-item-id":
      block.metadata.dataBindingStoreItemId,
    "data-content-control-data-binding-xpath": block.metadata.dataBindingXpath,
    "data-content-control-date-format": block.metadata.dateFormat,
    "data-content-control-id": block.metadata.id,
    "data-content-control-kind": block.metadata.controlKind,
    "data-content-control-list-item-count": countString(
      block.metadata.listItems?.length
    ),
    "data-content-control-lock": block.metadata.lock,
    "data-content-control-placeholder-doc-part":
      block.metadata.placeholderDocPart,
    "data-content-control-tag": block.metadata.tag,
    "data-content-control-text-multi-line": booleanString(
      block.metadata.textMultiLine
    ),
    "data-source-node-path": block.source?.nodePath,
    "data-source-package-path": block.source?.packagePath
  };
}

export function customXmlBlockProps(
  block: DocxRenderCustomXmlBlock
): CustomXmlBlockProps {
  return {
    "data-custom-xml-attribute-count": countString(
      block.metadata.attributes?.length
    ),
    "data-custom-xml-attribute-names": block.metadata.attributes?.length
      ? block.metadata.attributes
          .map((attribute) => attribute.name ?? "")
          .filter(Boolean)
          .join(" ")
      : undefined,
    "data-custom-xml-element": block.metadata.element,
    "data-custom-xml-uri": block.metadata.uri,
    "data-source-node-path": block.source?.nodePath,
    "data-source-package-path": block.source?.packagePath
  };
}
