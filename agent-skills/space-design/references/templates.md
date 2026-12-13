# Templates

`space_design_render` renders one HTML template at the format's exact pixel size, server side, in a Chrome with no
network and no script from your fields. Every field is plain text (HTML is escaped); colours are `#rrggbb`.

| Template | Use it for | Images |
|---|---|---|
| `photo-headline` | A generated or real photo as the background, headline and subline over it | `backgroundAssetId` |
| `gradient-headline` | Brand gradient with a headline; quick announcements | none |
| `quote-card` | A quote with its author | optional background |
| `release-announcement` | A version release: version badge, headline, what is new, URL | optional background |
| `screenshot-frame` | An app screenshot in a device frame with a headline | `screenshotArtifactId` (required) |
| `wide-banner` | Headers and covers (X header, LinkedIn banner, YouTube banner): text kept inside the safe area | optional background |
| `bold-thumbnail` | YouTube thumbnails and small cards: big short text, high contrast | optional background |
| `logo` | A logo with exact text: the brand kit's mark above (wide formats: beside) the name in `headline` and an optional tagline in `subline`; with no text the mark fills an app icon. Image models misspell names: set the name here | the brand kit's first logo |
| `stat-card` | One big number with its label and source ("42%", "Less routine work", "Team survey 2026") | none |
| `feature-list` | A title and up to five points in `features` (an array of text); more points go on carousel pages | none |
| `comparison` | Before / after in two columns (stacked in tall formats): `beforeTitle`, `before`, `afterTitle`, `after` | none |
| `testimonial` | A customer quote with `author` and `role`; a photo only as `backgroundAssetId` of an image the operator uploaded (others are refused) | optional operator upload |
| `event` | An event: `headline`, `date`, `location` (place or link) and `cta` | none |
| `carousel-slide` | A multi-page carousel: send `slides` (ordered page params: `headline`, `subline`, `cta`); one call returns `assets` in page order with a shared `groupId` and `groupIndex` (0-based). Page 1 shows "Swipe to continue", every page shows its position, only the last shows the CTA. Deliver all the group's asset ids in order | none |

## Fields (`params`)

| Field | Limit | Notes |
|---|---|---|
| `headline` | 140 characters | The main line. Short beats long. |
| `subline` | 280 | One supporting sentence. |
| `cta` | 40 | Button-like call to action ("Install in one command"). |
| `quote`, `author` | 400, 80 | `quote-card`. |
| `badge` | 40 | A small label ("New", "Open source"). |
| `version` | 24 | `release-announcement` ("0.3.0"). |
| `url` | 80 | Shown as text, never fetched. |
| `statistic`, `label`, `source` | 32, 140, 140 | `stat-card`. |
| `features` | up to 5 texts of 140 | `feature-list` (DESIGN_FEATURE_LAYOUT_MAX; more points: a carousel). |
| `beforeTitle`, `before`, `afterTitle`, `after` | 60, 280, 60, 280 | `comparison`; a new line in `before`/`after` starts a new line. |
| `role` | 100 | `testimonial`. |
| `date`, `location` | 100, 140 | `event`. |
| `colors` | `background`, `surface`, `primary`, `accent`, `text` | Override the brand kit's colours for this render only. |
| `focalX`, `focalY` | 0-100 (default 50) | The part of the background image the crop keeps. |
| `overlay` | 0-90 (default 45) | How much the background darkens under the text. |

The brand kit's colours, fonts and first logo apply to every template; `colors` overrides a single render.
A light background (luminance above 0.5) renders with `is-light`: dark ink, no glows or gradient text. Every template passes the quality gate with every ready-made colour combination in square, portrait, landscape, story and banner formats.
A kit's fonts are one of Inter, Commissioner (sans), Literata (serif) and JetBrains Mono (mono), each drawing Greek and Latin; a kit saved earlier with another name renders in Inter.

## Versions and resizes

Every render is a library asset that keeps its template and fields. Render again with changed `params` for a text edit
(no new image generation), or with another `formatId` for the same design at another size; pass `parentAssetId` (the
asset you started from) so the library keeps the versions together.
