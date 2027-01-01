import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultFileViewerCatalog } from "../src/presets/index.ts";
import { probePresetContent } from "../src/presets/extensions.ts";

describe("FileViewer image and office format routing", () => {
  const catalog = createDefaultFileViewerCatalog();
  const catalogWithOffice = createDefaultFileViewerCatalog({
    officeAssets: {
      assetBaseUrl: "/file-viewer/office/",
      calcAssetBaseUrl: "/file-viewer/office-calc/",
    },
  });

  it("routes TIFF/TIF to dokod.tiff across extensions and MIME types", () => {
    for (const [fileName, mimeType] of [
      ["scan.tif", "image/tiff"],
      ["scan.tiff", "image/tiff"],
      ["scan.tif", "image/tif"],
      ["scan.tiff", "application/octet-stream"],
      ["scan", "image/tiff"],
      ["scan", "image/tif"],
      ["scan", "image/x-tiff"],
    ] as const) {
      const hit = catalog.find(fileName, mimeType);
      assert.equal(hit?.id, "dokod.tiff", `expected dokod.tiff for ${fileName} (${mimeType})`);
      assert.equal(catalog.supports(fileName, mimeType), true);
    }
  });

  it("excludes HEIC/HEIF from flyfish.preset-lite so CSP-blocked heic2any is never invoked", async () => {
    for (const [fileName, mimeType] of [
      ["IMG_001.heic", "image/heic"],
      ["IMG_001.heif", "image/heif"],
      ["IMG_001.heic", "application/octet-stream"],
      ["IMG_001.heif", "application/octet-stream"],
      ["IMG_001.heif", undefined],
      ["IMG_001", "image/heic"],
      ["IMG_001", "image/heif"],
      ["IMG_001", "image/heic-sequence"],
      ["IMG_001", "image/heif-sequence"],
    ] as const) {
      assert.equal(catalog.find(fileName, mimeType), null, `expected no catalog renderer for ${fileName} (${mimeType})`);
      assert.equal(catalog.supports(fileName, mimeType), false);
    }

    const liteContribution = catalog.find("photo.png", "image/png");
    assert.equal(liteContribution?.id, "flyfish.preset-lite");
    assert.equal(liteContribution?.renderer.kind, "flyfish");
    if (liteContribution?.renderer.kind === "flyfish" && liteContribution.renderer.load) {
      const runtime = await liteContribution.renderer.load();
      const extensions = (runtime.preset?.renderers ?? []).flatMap((r) =>
        (r.definitions ?? []).flatMap((d) => d.extensions ?? []),
      );
      assert.equal(extensions.includes("heic"), false);
      assert.equal(extensions.includes("heif"), false);
      assert.equal(extensions.includes("jxl"), false);
      assert.equal(extensions.includes("png"), true);
    }
  });

  it("excludes ODP from flyfish.preset-office while keeping ODT, ODS, PPTX, and RTF routed", async () => {
    for (const [fileName, mimeType] of [
      ["deck.odp", "application/vnd.oasis.opendocument.presentation"],
      ["deck.odp", "application/octet-stream"],
      ["deck.odp", undefined],
      ["deck", "application/vnd.oasis.opendocument.presentation"],
    ] as const) {
      assert.equal(catalog.find(fileName, mimeType), null, `expected no catalog renderer for ${fileName} (${mimeType})`);
      assert.equal(catalog.supports(fileName, mimeType), false);
      assert.equal(catalogWithOffice.find(fileName, mimeType), null);
      assert.equal(catalogWithOffice.supports(fileName, mimeType), false);
    }

    // Non-regression: ODT, ODS, PPTX, RTF remain supported.
    assert.equal(catalog.find("doc.odt", "application/vnd.oasis.opendocument.text")?.id, "flyfish.preset-office");
    assert.equal(catalog.find("sheet.ods", "application/vnd.oasis.opendocument.spreadsheet")?.id, "flyfish.preset-office");
    assert.equal(
      catalogWithOffice.find(
        "slides.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      )?.id,
      "dokod.presentation",
    );
    assert.equal(catalog.find("notes.rtf", "application/rtf")?.id, "dokod.rtf");

    const officeContribution = catalog.find("doc.odt", "application/vnd.oasis.opendocument.text");
    assert.equal(officeContribution?.renderer.kind, "flyfish");
    if (officeContribution?.renderer.kind === "flyfish" && officeContribution.renderer.load) {
      const runtime = await officeContribution.renderer.load();
      const extensions = (runtime.preset?.renderers ?? []).flatMap((r) =>
        (r.definitions ?? []).flatMap((d) => d.extensions ?? []),
      );
      assert.equal(extensions.includes("odp"), false);
      assert.equal(extensions.includes("odt"), true);
      assert.equal(extensions.includes("ods"), true);
    }
  });

  it("excludes JXL from flyfish.preset-lite so unsupported browsers degrade cleanly", () => {
    for (const [fileName, mimeType] of [
      ["photo.jxl", "image/jxl"],
      ["photo.jxl", "application/octet-stream"],
      ["photo.jxl", undefined],
      ["photo", "image/jxl"],
    ] as const) {
      assert.equal(catalog.find(fileName, mimeType), null, `expected no catalog renderer for ${fileName} (${mimeType})`);
      assert.equal(catalog.supports(fileName, mimeType), false);
    }
  });

  it("probes HEIC/HEIF, ICO/CUR, and TIFF/BigTIFF signatures including extensionless MIME fallback", () => {
    const heicBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
      0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
    ]);
    assert.equal(probePresetContent({ fileName: "IMG_001.heic", mimeType: "image/heic", bytes: heicBytes }), true);
    assert.equal(probePresetContent({ fileName: "IMG_001", mimeType: "image/heic", bytes: heicBytes }), true);
    assert.equal(
      probePresetContent({ fileName: "IMG_001.heic", mimeType: "image/heic", bytes: new TextEncoder().encode("<html></html>") }),
      false,
    );

    const curBytes = new Uint8Array([0x00, 0x00, 0x02, 0x00, 0x01, 0x00]);
    assert.equal(probePresetContent({ fileName: "cursor.ico", mimeType: "image/vnd.microsoft.icon", bytes: curBytes }), true);
    assert.equal(probePresetContent({ fileName: "cursor", mimeType: "image/vnd.microsoft.icon", bytes: curBytes }), true);

    const bigTiffBytes = new Uint8Array([0x49, 0x49, 0x2b, 0x00, 0x08, 0x00, 0x00, 0x00]);
    assert.equal(probePresetContent({ fileName: "big.tiff", mimeType: "image/tiff", bytes: bigTiffBytes }), true);
  });
});
