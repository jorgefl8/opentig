# Third-party notices

## PDF.js and parse5

OpenTig uses [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) to render PDF documents locally. PDF.js and the adapted text-layer styles are copyright Mozilla Foundation and licensed under Apache License 2.0. The distribution includes its license and the notices supplied with its CMaps, standard fonts, and WebAssembly decoders.

[parse5](https://github.com/inikulin/parse5), licensed under MIT, parses HTML when embedding repository assets into isolated document previews.

## Geist, Geist Mono, Inconsolata, JetBrains Mono, Plus Jakarta Sans, and Space Grotesk

OpenTig bundles these variable fonts via Fontsource. Their copyright notices and license texts, with those of Departure Mono and KaTeX, ship in the client's `licenses/` folder.

- [Geist and Geist Mono](https://vercel.com/font): SIL Open Font License 1.1, Vercel
- [Inconsolata](https://fonts.google.com/specimen/Inconsolata): SIL Open Font License 1.1, Raph Levien
- [JetBrains Mono](https://www.jetbrains.com/lp/mono/): SIL Open Font License 1.1, JetBrains
- [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans): SIL Open Font License 1.1, Tokotype / Gumpita Rahayu
- [Space Grotesk](https://floriankarsten.github.io/space-grotesk/): SIL Open Font License 1.1, Florian Karsten Typefaces

## Departure Mono

OpenTig vendors [Departure Mono](https://departuremono.com/) (v1.500) as a selectable monospaced pixel font for diffs and the editor.

- Author: Helena Zhang
- License: SIL Open Font License 1.1
- Files: `src/renderer/assets/fonts/departure-mono/`

## KaTeX

OpenTig uses [KaTeX](https://github.com/KaTeX/KaTeX) and its bundled fonts to render math in Markdown previews.

- License: MIT, copyright Khan Academy and other contributors

## vscode-icons

Files under `public/vscode-icons/`, the website OpenCode mark adapted from that set, and the derived mapping in `src/renderer/assets/vscode-icons-map.json` (compacted from its theme manifest by `scripts/compact-vscode-icons.mjs`) originate from the [vscode-icons project](https://github.com/vscode-icons/vscode-icons).

- Project source code: MIT License
- Icons: [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/)
- Branded icons: remain subject to their respective owners' copyright and trademark terms

The assets are bundled for file-type identification. OpenTig does not claim ownership of third-party marks and does not imply endorsement by their owners.

## Tabler Icons

The application's interface icons come from [Tabler Icons](https://github.com/tabler/tabler-icons) (`@tabler/icons-react`) under the MIT License.

## trash

OpenTig uses the [`trash`](https://github.com/sindresorhus/trash) package to move files and folders to system Trash on Windows, macOS, and Linux.

- Version: 9.0.0
- License: MIT
- Pinned to 9.0.0 because 10.x pulls in `braces` affected by [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), which has no patched release. OpenTig disables glob expansion and tests literal file and directory paths against the native Trash. Revisit this pin when the upstream dependency chain is fixed.
- Under WSL, this version uses Linux Trash rather than the Windows Recycle Bin integration introduced in 10.x.
- Linux support follows the XDG Trash specification; upstream documents it as weakly maintained, so CI runs an Ubuntu Trash smoke test.

## jsonc-parser

OpenTig uses Microsoft's [`jsonc-parser`](https://github.com/microsoft/node-jsonc-parser), licensed under MIT, to find syntax problems in JSON and JSON-with-comments files open in the Files editor.

## ws

OpenTig uses [`ws`](https://github.com/websockets/ws) for its authenticated server WebSocket transport.

- Version: 8.22.0
- License: MIT

## uqr

OpenTig uses [`uqr`](https://github.com/unjs/uqr) to render one-use Web Access pairing links as QR codes locally in the renderer.

- Version: 0.1.3
- License: MIT

## Grok provider mark

The Grok SVG path in `AiProviderIcon.tsx`, also used in `website/src/assets/icons/grok.svg`, is adapted from [Lobe Icons](https://github.com/lobehub/lobe-icons/blob/master/src/Grok/components/Mono.tsx). It identifies the selected CLI provider; the mark remains subject to its owner's trademark terms and does not imply endorsement.

MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Phone navigation bar

The glass of the phone's bottom bar is [GlassSurface from React Bits](https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Components/GlassSurface), copyright (c) 2026 David Haz. It is incorporated into OpenTig, not distributed as a component of its own. The files `src/renderer/components/effects/GlassSurface.tsx` and `GlassSurface.css` stay under its license, MIT + Commons Clause, instead of OpenTig's: you may not sell, sublicense, or redistribute that component by itself, in a bundle, or as a port. The full notice:

```text
MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Public website

The Astro landing page in `website/` includes MIT-licensed landing-page code, copyright (c) 2026 Jorge Florentino Serra, including its layout, logo carousel, and OGL terminal background. The original copyright and permission notice is preserved in `website/LICENSE.txt`.

The website bundles Geist, Inconsolata, and [Geist Pixel Triangle](https://github.com/vercel/geist-pixel-font) under SIL Open Font License 1.1. The font copyright and license texts are included in `website/public/fonts/*-OFL.txt`. The website's Inconsolata WOFF2 fixes the width axis at its normal value (100), retaining the full character set and variable weights. Asset regeneration is documented in [the website guide](docs/website.md).

Tabler SVG icons are provided by `@tabler/icons` under MIT. OGL is MIT-licensed. The copied Claude Code, Codex, OpenCode, Grok, npm, and Windows marks identify tools or platforms; their respective owners retain trademark rights, and their display does not imply endorsement.

The website adapts [Gooey Nav from React Bits](https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Components/GooeyNav), copyright (c) 2026 David Haz, under its MIT + Commons Clause license. The full upstream notice is preserved in `website/public/licenses/react-bits.txt`; this component is incorporated into the OpenTig website, not distributed as a standalone component library.

The hero adapts [Typing Text from Kokonut UI](https://github.com/kokonut-labs/kokonutui/blob/main/components/kokonutui/type-writer.tsx), copyright (c) 2025 kokonutUI, under MIT. Its full notice is preserved in `website/public/licenses/kokonut-ui.txt`. The animation uses Motion, also MIT-licensed.
