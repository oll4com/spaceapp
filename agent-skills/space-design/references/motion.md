# Motion (MP4 and GIF)

Motion is rendered in this pane and uploaded with `space_design_save_asset`: a **ready preset** for a template design
(below), or your own HyperFrames composition for everything else (read the `space-hyperframes` skill first).

## Ready presets (a template design in motion)

A request with `params.motionPreset` (the Studio's **Animate**, or a requester's `engine: "MOTION"` with a `templateId`)
names one; `space_design_next`'s `note` gives the command. Write no composition:

| Preset | What moves | Template |
|---|---|---|
| `reveal` | every element comes in, in reading order (logo, badge, headline, subline, cta) | any |
| `kinetic-headline` | the headline builds up word by word, the rest follows | any |
| `logo-sting` | the logo pops in, then its name and tagline | `logo` |
| `count-up` | the statistic counts up to its value | `stat-card` |
| `carousel-reel` | the pages play one after the other as one video (`params.slides`, one entry per page) | `carousel-slide` |

1. Save the request's `params` and `brandKit` as JSON files in a scratch directory of this session. Text goes in the
   file, never on the command line (it is requester data).
2. For each format run the script the `note` names:
   `node <script> --preset <id> --template <templateId> --format <formatId> --params params.json --brand-kit brandKit.json --duration <motion.defaultDurationSec> --out <dir>`
   (`--gif` when the pane's `motion.gif` is on; `--background <path>` or `--logo <path>` from `space_design_asset_file`
   when the still has a picture or the kit's logo is an artifact). The format must take motion (`maxDurationSec`).
3. It writes `motion.mp4` at the format's exact size (and `motion.gif`), and `start.png`, `middle.png`, `end.png` taken
   from the finished video: look at all three. Its answer says `endsOnStill` (the last frame is the still itself) and
   `overflow` (text that does not fit: shorten it, as for the still).
4. `space_design_save_asset` the MP4 (and the GIF) with `engine: "MOTION"`, the `formatId`, the `requestId` and
   `parentAssetId` the still it animates (the brief names it), then deliver. Delete the scratch files.

The presets keep the standard themselves: one entrance per element, no flashes, every text on screen for its reading
time (2 s, 0.3 s a word when longer), the finished design held at the end, never longer than the format allows (the
script fails rather than cut reading time: fewer words or pages, or a longer format). An odd-sized format (`linkedin`,
1200×627) is encoded 4:4:4, which Safari and iOS do not play: say so in the delivery message.

## Your own composition (HyperFrames)

1. Pick the format: a `VIDEO` or `BOTH` format (`story`, `tiktok`, `square`, `x`, `linkedin` …) and keep the duration at
   or under its `maxDurationSec` (`references/formats.md`); the pane's default is `motion.defaultDurationSec`.
2. Build the composition at the format's exact pixel size, with the brand kit's colours and fonts; keep text inside the
   safe area for the whole animation.
3. Render the MP4 with the pinned `hyperframes` CLI into a scratch directory of this session (never the repository).
   When the pane's `motion.gif` is on, also make a GIF of the same composition (short, at most 10 s, palette-optimised).
4. Look at frames from the start, the middle and the end before uploading.
5. `space_design_save_asset` with the absolute path, the `formatId`, `engine: "MOTION"`, a label and the `requestId`.
   The API checks the file's bytes (MP4, GIF, PNG, JPEG, WebP only) and stores it as a Media artifact of this room.
6. Deliver the MP4 (and the GIF) with `space_design_deliver`. Delete the scratch files afterwards.
