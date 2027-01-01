import type { ThemeRegistrationRaw } from "@shikijs/core";

/**
 * dokod's own code colours, light and dark.
 *
 * The transcript is full of code and diffs, so this is product surface, not a
 * developer nicety. Two rules decided every value here:
 *
 * - every colour clears 4.5:1 on the surface it sits on, checked in
 *   `dokodCodeTheme.spec.ts` rather than by eye;
 * - a diff never relies on hue alone. Red and green are one channel for the
 *   people who can separate them; the `+` / `−` at the head of the line is the
 *   channel for everyone else, so it is emphasised rather than decorative.
 *
 * The two diff tints cannot be told apart in greyscale — no pair of same
 * lightness tints can — which is exactly why the sign carries the meaning.
 */

import { dokodCodeColors, dokodCodeSurface } from "./codePalette.generated";

export type DokodCodeMode = keyof typeof dokodCodeColors;

function settingsFor(mode: DokodCodeMode) {
  const palette = dokodCodeColors[mode];
  return [
    { settings: { foreground: palette.foreground } },
    {
      scope: ["comment", "punctuation.definition.comment", "string.comment"],
      settings: { foreground: palette.comment, fontStyle: "italic" }
    },
    {
      scope: [
        "keyword",
        "storage",
        "storage.type",
        "storage.modifier",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "entity.name.tag",
        "markup.bold"
      ],
      settings: { foreground: palette.keyword }
    },
    {
      scope: [
        "string",
        "string.quoted",
        "string.template",
        "constant.character",
        "constant.other.symbol",
        "markup.inline.raw"
      ],
      settings: { foreground: palette.string }
    },
    {
      scope: [
        "constant.numeric",
        "constant.language",
        "support.constant",
        "constant.other"
      ],
      settings: { foreground: palette.number }
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call.generic",
        "variable.function"
      ],
      settings: { foreground: palette.function }
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
        "entity.name.namespace"
      ],
      settings: { foreground: palette.type }
    },
    {
      scope: [
        "punctuation",
        "meta.brace",
        "keyword.operator",
        "punctuation.separator",
        "punctuation.terminator"
      ],
      settings: { foreground: palette.punctuation }
    },
    {
      scope: ["variable", "variable.parameter", "meta.object-literal.key"],
      settings: { foreground: palette.foreground }
    },
    {
      scope: ["markup.inserted", "meta.diff.header.to-file"],
      settings: { foreground: palette.diffAddedSign }
    },
    {
      scope: ["markup.deleted", "meta.diff.header.from-file"],
      settings: { foreground: palette.diffRemovedSign }
    },
    {
      scope: ["meta.diff.range", "meta.diff.header"],
      settings: { foreground: palette.comment }
    }
  ];
}

export const dokodCodeThemeLight: ThemeRegistrationRaw = {
  name: "dokod-light",
  type: "light",
  bg: dokodCodeSurface.light,
  fg: dokodCodeColors.light.foreground,
  settings: settingsFor("light")
};

export const dokodCodeThemeDark: ThemeRegistrationRaw = {
  name: "dokod-dark",
  type: "dark",
  bg: dokodCodeSurface.dark,
  fg: dokodCodeColors.dark.foreground,
  settings: settingsFor("dark")
};
