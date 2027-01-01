---
name: dokod-prototype
description: Build throwaway interactive prototypes to compare variants or validate a state model. Use when there is no design mockup and 2–3 different UI directions need exploring, or when you only want to test interaction feel first, before touching the real implementation or upstream dependencies. For system architecture design, use dokod-architect.
---

# Throwaway interactive prototypes

The only purpose of a prototype is to **answer a design question fast with a real experience that runs**. After a direction is chosen, implement it to production standards and remove the prototype code completely.

## Hard rules

1. **Focus on one component or question at a time**: Do not lump a whole large system together ("dashboard" is too big, "metric card" or "filter bar" is just right). First write down in one sentence the question to answer.
2. **Real forks, not reskins**: For UI exploration, make **3 variants** by default (at most 5). They must take different positions along **one clear axis** (structural layout, information density, visual emphasis, typographic hierarchy, or interaction pattern). Changing only the colors or tweaking copy does not count as a new variant. Name each one by its direction (such as `Restrained`, `Editorial`, or `Dense`), not `Variant A/B/C`.
3. **Do not pollute production code while exploring**: A prototype is only a read-only or stub demo. Do not connect real writes, and do not change production logic along the way.
4. **Real content at full size**: Use copy, names, and list lengths that match the real business (no lorem ipsum, and no 3 rows of fake data for show). Show one complete variant at a time (avoid postage-stamp thumbnails that distort spacing), and make switching instant, with no transition animation.

## Choose where to build it

Prefer to build the variants in the real host page, and keep the real navigation, data, and surrounding context. When the prototype lives in a host page, you may use a development-only parameter such as `?__variant=quiet` with a floating switcher in its own neutral style, so that it does not blend into the design system. If you are testing the feel first only because an upstream interface or dependency is not ready yet, directly deliver a standalone interactive prototype outside the commit scope (`dokod-inline-html`), and do not write unconnected placeholders or temporary compatibility logic into the production branch. When a development server exists and is suitable to make public, deliver directly in the host page by the preview rules in `dokod-browser`. Otherwise, deliver a standalone view that fits what you need to verify:

- **Visual comparison**: Build a comparison view from same-size screenshots of the real host page, so that the user can switch between them directly at the same size and position.
- **Interaction and state validation**: Provide a standalone, working prototype for a single component or state model, and show the state needed to check its behavior.
- **Rules for standalone views**: Write, preview, and deliver both comparison views and standalone prototypes as self-contained HTML, following `dokod-inline-html`. Keep the file outside the commit scope and make revisions at the same path. Keep the switcher simple, support keyboard control such as `←`/`→`, and do not let it cover the main content on narrow screens.

## Delivery and convergence

1. **Check it yourself before delivery**: In a browser or preview, switch to and interact with every variant once, and confirm that there are no errors and no dead buttons.
2. **Present the trade-offs honestly and let the user choose**: In your conversation reply, briefly list each variant's position on the axis, the scenarios it suits, and its cost (do not put these inside the UI prototype page). You may clearly recommend one, but the user decides. Give the access path or the way to switch, and the widths you checked, then stop and wait for the decision.
3. **Implement and clean up after the choice**: After the user picks a direction (or a combination of elements), implement it properly in production code with the project's Tokens and conventions. Then delete the files of the variants not chosen, the switcher, and the `?__variant` leftovers. If the user asks for another round around one direction, fork again along that direction.
