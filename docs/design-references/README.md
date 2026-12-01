# Design references

Source: LifeSaver Figma file (copy key `dcpn29vOPhwrCtFMJC4Eki`), page "01 — LifeSaver Mobile".
Typeface: Inter (Regular, Semi Bold, Bold).

## Frames

Screens 01-23 are 393×852. Screen 24 is 360×800 (Compact) and screen 25 is 412×915 (Large).
Reference sheets: UI states, Static destinations & flow table, Future Foundation plan.
Node ids for all 25 screens are in `frontend/constants/screens.ts`.

## Colours (Figma variables)

| Name | Hex |
|---|---|
| Navy | `#102A43` |
| Primary | `#2563EB` |
| Emergency | `#E53935` |
| Text | `#172B4D` |
| Light blue | `#EAF3FF` |
| Background | `#F6F8FC` |
| Surface | `#FFFFFF` |

Also read from nodes: emergency tint `#FFF0EF`, emergency border `#F9D7D4`, muted text `#61738A`.

## Component measurements (from Figma)

| Component | Spec |
|---|---|
| Button | height 52, radius 14, Inter Bold 14 |
| Input | height 50, radius 14, border 1.5, padding 14, gap 10, icon 18, label Semi Bold 12, text Regular 14 |
| OTP box | height 58, radius 12, gap 8, digit Semi Bold 23, error border `#E53935` |
| SOS card | radius 20, padding 18, border 1 |
| Page padding | 20 |
| Tab bar | height 72 |
| Search field | height 48 |

Values not yet read from Figma are marked `[ESTIMATED]` in `frontend/theme/tokens.ts` and are calibrated screen by screen.

## Artboard chrome

The 32px Android status bar and 24px gesture bar drawn in the artboards are device UI. The app uses real safe-area insets instead.

## Full-resolution exports

Place exports in this folder (for example `11-home.png`) as they are provided.
