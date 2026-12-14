# Style tile v0.1: neon synthwave

**Live canvas (private to the project owner):** https://claude.ai/artifact/Bg1XZvavDZNf93qu2d7eHS
**Source archived here:** [`style-tile-v0.1.dc.html`](./style-tile-v0.1.dc.html). This is the canvas file as published on 2026-12-12. It needs the canvas editor's runtime to render, so open the link above to see it.

The tile is the reference look for the Phase 2 browser table. The values below are the ones the code will use. If the tile changes, update this file in the same commit.

## Palette

| Token | Hex | Job |
|---|---|---|
| `midnight` | `#0D0221` | Sky, felt, panels |
| `panel` | `#150833` | Raised panels |
| `magenta` | `#FF2A6D` | Primary neon: splashes, the grid, raise |
| `cyan` | `#05D9E8` | Secondary neon: rails, labels, call |
| `sunsetOrange` | `#FF6C11` | The sun, the pot, the shot clock |
| `sunsetYellow` | `#FFD319` | The sun, the pot, the shot clock |
| `ultraviolet` | `#7B2FF7` | Depth and glow. **Large type only** (3.4:1 on midnight) |
| `offWhite` | `#F5F3FF` | Text, card faces |
| `muted` | `#B9AEDC` | Labels (9:1 on panel) |

Card suit colors: standard deck uses black `#0D0221` and red `#D3003F`. The four-color option adds blue diamonds `#0057D9` and green clubs `#00804A`. All of these pass 5:1 or better on the card face.

## Type

| Font | Job |
|---|---|
| Monoton | Logo and neon signs (ring names) |
| Audiowide | Splashes ("ALL IN!") and headings, buttons |
| Orbitron | Numbers: chip counts, pot, clock |
| Inter | Menus, body text, subtitles |

All four are under the SIL Open Font License, so they're free to ship with the app. The app will bundle them rather than load them from Google, so there are no third-party calls.

## Effects

- **Glow:** edges only on cards. Strength is a single setting (the tile's "glow" tweak) so Low-effects mode can turn it down in one place.
- **Scanlines:** faint, and they can be switched off.
- **All-in:** the grid speeds up, the sun pulses, and "ALL IN!" appears with a split magenta and cyan edge.
- **Guardrails:** nothing flashes more than three times a second, and Reduce motion turns off shake, flicker and glitch.

## Open feedback on the tile

These are still waiting for the project owner's reaction. The defaults in brackets are what the build uses until then.
- Glow level: house strength, louder or quieter? *(default: as on the tile)*
- Title scene: keep the sun and Coast Mountains silhouette? *(default: keep)*
- Card faces: bright white, or tinted? *(default: bright white, for readability)*
- Avatar direction: flat cartoon with neon rim light? *(default: yes)*
