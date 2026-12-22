# Interface audit, 21 December 2026

Method: the impeccable 4.8 audit (rule scan of the source and of every rendered screen), axe-core on every screen in light and dark, layout at sizes from 320x568 to 1920x940, and contrast measured from rendered pixels. Scores are the auditor's judgement.

| Area | Before | After | What changed |
|---|---|---|---|
| Accessibility | 2 | 3 | Contrast, spoken names of map markers, focus no longer hidden behind the dock |
| Performance | 3 | 3 | Route lines are redrawn only when they change |
| Theming | 3 | 4 | Readable line badges, one type scale, solid panels for people who ask for less transparency |
| Responsive | 2 | 3 | Search results clear the dock, 44 px targets, trips framed beside the panel in landscape |
| Consistency | 3 | 4 | Borders, disabled states and map controls share one set of colours |
| **Total** | **13/20** | **17/20** | |

## Contrast

Targets: 4.5:1 for text (3:1 when large), 3:1 for icons and for the edges of buttons and fields. Measured at 390x844 over the map, again after the bar moved to the top of the screen.

| | Light | Dark |
|---|---|---|
| Button and field edges below target, before | 39 of 56 | 54 of 56 |
| Button and field edges below target, after | 0 of 47 | 0 of 47 |
| Lowest text, after | 4.7:1 | 4.7:1 |
| Lowest button or field edge, after | 3.1:1 | 3.6:1 |

`test/contrast.test.ts` keeps this true for the lightest ground, the lake, tower walls and a vehicle marker behind the text.

## Fixed

- **P1** Secondary buttons and fields barely stood out from the glass.
- **P1** Search results slid under the dock on short screens.
- **P1** Keyboard focus could land behind the dock.
- **P1** White numbers on the Line 5 (2.5:1) and Line 6 (3.9:1) badges.
- **P1** A picked address could show as an empty field.
- **P1** Results stayed invisible until their entrance animation started.
- **P2** Disabled buttons were too faint to read, several targets were 40 px, and marker names left out the route number.

## Left as they are

- "Card inside card": the outer card is the screen's glass panel, not a card.
- The soft colour behind the login page.
- The compass and live-position buttons on the map are 38 px, smaller than the 44 px guideline, to keep the map clear.
- Links inside sentences on the credits page are shorter than 44 px, which the guideline allows.

## Not tested

A real phone, a real screen reader, Safari itself and Firefox. The panel was also tested in WebKit, the engine Safari uses. Frame rate was measured on a computer with built-in Intel HD 630 graphics, at phone resolution: 60 frames a second while the 3D map turned.
