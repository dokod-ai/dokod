# Model brand icons

Selected monochrome and color SVGs from [Lobe Icons](https://github.com/lobehub/lobe-icons),
`@lobehub/icons-static-svg` version **1.95.1**, distributed under the included MIT LICENSE.

Source archive: https://registry.npmjs.org/@lobehub/icons-static-svg/-/icons-static-svg-1.95.1.tgz

Integrity (SHA-512): `Hw7EPPgVnC4NZLXBfTNJG6hyQgqECfUPC11VVXodPSr1aebKcFxDZlSpxhWwYNdCc6bhxps/x5TtXoPmfKH2ag==`

The monochrome `openai.svg` and `grok.svg` and eight `<brand>-color.svg` files are
copied from the archive. Kimi’s white letterform is changed to black for visibility
on light backgrounds; its blue accent is preserved. The local `kimi-color-dark.svg` variant uses a white letterform for dark surfaces,
with the same blue accent. All other assets are unchanged.
`antigravity.svg` is the unchanged monochrome mark from version **1.107.0** of the same package
(SHA-512 `eCcev8PGmtOMm67S/bzLHM/XH9XOMbdv5PW8h2gfpT7O81DbD+dz+91+I5P9YPS1HdLXViXFsHZH/jUBBvJNcA==`).
Color variants are used for Claude, DeepSeek, Zhipu, Gemini,
Qwen, MiniMax, Hunyuan and Kimi (the Moonshot model family). OpenAI and Grok
have no color variant in this archive; their monochrome marks render through CSS masks in the model picker, using
the surface's text color in both light and dark themes.
Only imported assets are bundled;
there is no icon-library runtime dependency or browser request to a third-party CDN.
Conversation task rows render the OpenAI, Claude, Grok and Antigravity marks as CSS masks in the
row's text color to identify the Agent (`AgentMonoIcon.tsx`).
Elsewhere, brand marks identify the model family, independently of its configured connection.
