---
name: dokod-inline-html
description: Use to create or revise single-file HTML, including data charts, reports, dashboards, interactive prototypes, and games. Covers both pages shown inline in the conversation and standalone files.
---

# Delivering single-file HTML

## 1. Choose how to deliver

The core test is whether **seeing it is clearer than reading it**:

- **Inline HTML**: Use it when looking at a layout, a comparison of options, a data distribution, or a state flow leads to a judgment faster than reading text does. It is shown embedded in the Web reply.
- **Standalone HTML**: It suits long reports, data dashboards, and pages that need a cover, multi-section navigation, or sidebar annotations. Deliver it as an ordinary file link.
- **Reply text or `mermaid`**: When text, a list, or a table can explain a comparison directly, write it in the reply text. Write static flow, sequence, state, and structure diagrams as `mermaid` code blocks.

## 2. Choose a template and a way to present

Start a new page from the matching template. The templates use English sample text. Write the page's text in the conversation's language and set `lang` to match:

- For charts, comparisons of options, and small demos in the conversation, use the [basic skeleton](references/theme-and-template.md#2-basic-skeleton).
- For games and interactive diagrams operated within one screen, use the [single-screen template](references/stage.md).
- For reports and dashboards, use the [reading template](references/report.md).
- For a UI change, a flow change, or a comparison of options, also read [Before-and-after comparison](references/before-after.md).
- When the page has toggle controls, action buttons, or click-to-reply feedback, also read [Controls and click-to-reply](references/controls.md).

When you compare a UI or a flow before and after a change, the core goal is that the reader recognizes at a glance, without reading long text, **which places changed, what they looked like before, and why they changed**. When you compare all-new options, focus on letting the reader see at a glance **how the options differ and what each one gains and costs**. Choose the visual approach that fits the content, such as side by side, a before/after toggle, highlighted areas of difference, or numbered callouts. Make sure the explanations do not cover the UI itself.

When you revise an existing web page or a third-party page, keep its original layout, breakpoints, and scrolling behavior. When it needs a new layout, make the changes in a copy.

## 3. Blend into the conversation

- **Background**: An inline page sits directly on the background of the bubble or the conversation flow. Keep the root canvas transparent, and do not add a card, an outer frame, or a stage background around the scene or the charts.
- **Colors**: For the colors, borders, and corner radii of the UI, use the [theme variables](references/theme-and-template.md#1-theme-variables) that the host provides. The host adjusts them to the background the page sits on, so that blocks and controls stay easy to see. The scene that a piece draws keeps its own colors.
- **Top-right corner**: The host floats its action buttons here. Leave `112px` free on the right of the first row, and leave no blank space above the first row.
- **Size**: The width follows the reply column, and the content determines the height. Give chart containers a fixed pixel height.
- **Light and dark switching**: The host provides it. Do not put a light/dark theme button in the page.
- **Click-to-reply**: When an inline page needs to collect a preference between options, further comments, or form content, it can use the host bridge to fill the input box, or to send directly after the user clicks. When you need formal confirmation or authorization, keep using the current session's flow for asking questions.
- **Runtime scope**: Write all CSS, JS, and images into the single file, and use HTTPS addresses for external libraries. The page runs in an isolated iframe. It cannot store data persistently, open pop-ups, or navigate the host page directly.

## 4. Preview and deliver

1. Write the final version to a file, and keep the original path when you revise it. Then preview it with the `path` of `workspace_html_preview`. Use `mode="inline"` for an inline page and `mode="standalone"` for a standalone file. Preview an inline page that uses the single-screen or reading template in both modes, because it switches to the standalone layout when it is opened in the sidebar.
2. Preview once in light and once in dark, then check a narrow screen with `width=390`. Deliver after all of these conditions are met:
   - The preview returns `ok=true`, and there is no unexpected horizontal overflow.
   - In the inline screenshot, the host buttons in the top-right corner do not cover text or controls.
   - The text is clear, and the boundary and name of every option group are visible.
3. To deliver an inline page, write the conclusion in the reply text first, then start a new paragraph and put in the `citation` that the preview returned, unchanged. To deliver a standalone file, use an ordinary file link. When the page is opened standalone, and in external IM, neither the inline page nor the host bridge is shown, so write the conclusion and anything the user needs to decide in the reply text.
4. The owner's own Mac does not have this preview tool. On a Mac, check the source code, then write the reference with an absolute path, for example `![Trend chart](file:///Users/alice/dokod/report.html?render=inline)`.
