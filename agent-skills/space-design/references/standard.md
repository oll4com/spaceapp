# The designer's standard

Every graphic, motion piece and app this pane hands over meets this standard. Check it at step 5 of the loop, before
`space_design_deliver`. The quality gate measures what it can (contrast, size as seen, overflow, safe area); the rest is
your job: look at the output and go through the list for its kind.

## Graphics

- **One message per graphic.** A reader gets it in two seconds. A second message is a second graphic or a carousel page.
- **Word budget by format family** (headline + subline + cta, not the logo or URL):

  | Family | Formats | Words |
  |---|---|---|
  | Tiny | `ph-thumb`, `app-icon`, `linkedin-company` | 0–3 |
  | Thumbnail | `yt-thumb` | 3–6 |
  | Banner and cover | `linkedin-banner`, `x-header`, `fb-cover`, `yt-banner`, `devto-cover` | up to 10 |
  | Post and preview | `og`, `square`, `portrait`, `ig-landscape`, `fb-post`, `x`, `linkedin`, `github-social`, `ph-gallery`, `blog-hero`, `pinterest` | up to 20 |
  | Vertical | `story`, `tiktok` | up to 25, inside the safe area |

  Over budget: cut words first, then move the rest to a carousel (`carousel-slide`) or to the post text.
- **The gate's limits** (`DESIGN_CHECK_LIMITS`): contrast at least 4.5:1 for normal text and 3:1 for large text (24 px,
  or 18.66 px bold, as seen); no text smaller than 9 px as seen on a 375 px phone; no overflow; everything inside the safe
  area. Passing is the floor, not the goal: aim for 7:1 on body text and headlines a phone reader sees without zooming.
- **Text on photos:** never on a busy part of the picture. Move it to a calm area (`focalX`, `focalY`), or add a scrim
  (`overlay`) until the gate passes.
- **Never meaning by colour alone.** Red versus green, or any colour pair, is never the only difference: add a word, an
  icon, a sign (+ / −) or a position (before / after columns).
- **Plain language:** short words, active verbs, numbers as digits, no jargon the brief did not use.
- **No capitals in body text.** Capitals are for short labels and badges only; sentences in capitals are slow to read.
- **The `description` is the alt text.** Write it for someone who cannot see the image: what it shows first, then every word
  on it exactly as written. No "image of", no filler.

## Motion

- No more than **three flashes per second**, and no large saturated-red flashes at all.
- Every on-screen text stays at least **two seconds** (longer for more than five words: about 0.3 s per word).
- **It works without sound:** captions for speech, the message carried in text and picture, never in the audio only.
- The **final frame holds at least one second**, with the message or the call to action readable.
- Movement serves the message: one entrance per element, no constant looping behind text.

## UI (apps, sites and prototypes)

- **WCAG 2.2 AA.** Contrast 4.5:1 for text, 3:1 for large text, icons and control borders.
- **Touch targets at least 44×44 px.**
- **Full keyboard use** with a logical tab order and a **visible focus ring** on every control; nothing reachable only by hover.
- **Every field has a label** (a visible `<label>`, not a placeholder only); errors name the field and how to fix it.
- Respect **`prefers-reduced-motion`** (no parallax, no auto-playing motion) and **`prefers-color-scheme`** (light and dark both pass contrast).
- **Layout works from 360 px wide** without horizontal scrolling.
- **Body text 16 px or larger**, line height about 1.5, lines no longer than about 75 characters.
- **One primary action per screen**; other actions look secondary.
- **Empty, loading and error states** for every list, form and data view.
- **Lighthouse accessibility 95 or higher** before you hand an app over (`references/ui-stack.md`).

## Modern look (all kinds)

- Generous white space; when in doubt, remove an element rather than shrink the gaps.
- A clear type scale: few sizes with a visible step between them, at most two weights per card.
- A restrained palette: the brand kit's colours, one accent, neutrals for the rest.
- Real content: the brief's words, real numbers and names the operator gave. Never lorem ipsum or invented testimonials.
- One set of tokens for radius and shadow across the piece: the same corner rounding everywhere, one or two shadow levels.
