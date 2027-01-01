# Read Figma files

## Parse links

- The file key is in `/design/<fileKey>/` or `/file/<fileKey>/`. For a branch link `/design/<fileKey>/branch/<branchKey>/`, pass `<branchKey>` as `fileKey`.
- Convert `node-id=1-2` in the URL to `1:2` before you pass it to a tool. When the link has no `node-id`, first call `get_metadata` to list the Frames, confirm the target, and then fetch its details.

## Choose tools (the tools that `dokod.tool_search` actually finds take precedence; the names below are common in the official Figma MCP)

- **`get_design_context`**: Call it once per target Frame (the same request includes a screenshot) to get reference code, exact values, bound variables, component instances, and asset links. The React/Tailwind code it returns is only a reference. You must rewrite it with the project's components and Tokens, and do not paste it directly. If the result is marked as sparse, read the visible child nodes it lists in parallel.
- **`get_screenshot`**: Call it only when `get_design_context` did not return a screenshot, to get a baseline for comparison.
- **`get_variable_defs`**: Get the names and values of the variables that a node uses, and map them to the project's Tokens.
- **`get_metadata`**: For a large page, look at the layer tree and sizes first to locate child nodes.

## Priorities

- **Variable name > raw color value**: When `gray/600` is bound, map it to the project's matching Token, even if the hex has drifted slightly.
- **Code Connect > guessing by name**: When a Code Connect mapping exists, prefer the component and props it specifies.
- **Auto Layout > absolute coordinates**: Prefer the gap and padding from Auto Layout to express layout intent.
- **Downloaded assets > temporary Figma links**: The asset URLs that Figma returns expire. Images and SVGs must be saved into the project's static assets directory, and do not leave Figma URLs in the code. Use node screenshots only as comparison targets, not as project assets.
