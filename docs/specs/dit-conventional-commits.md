# Conventional Commits for dit

_Written 2026-11-29. Canonical commit message convention for `dit` (human-written and LLM-generated)._

## Format

A `dit` commit message is a single line with an optional scope:

```text
<type>(<scope>): <description>
<type>: <description>
```

- **One line only.** Commit messages render inline in the dit panel (`2 saves since '…'`), the CLI log, and the web commit log.
- **Lowercase** `type`, `scope`, and description start (keep real casing on acronyms or proper nouns like `EQ`, `MIDI`, `FX`, `Serum 2` only when needed — plain lowercase reads best).
- **Past tense** description (`added`, `tightened`, `rebalanced`, `extended`), **no trailing period**.
- **Target length:** under 72 characters.

## Types

Every commit uses exactly one of eight types. There is no catch-all (`wip`, `session`, `update`): when a commit spans multiple disciplines, pick the **single most dominant type** using the tie-break order below (highest priority first).

| Priority | Type        | Use for                                                                                                         | Diff signals                                                                                                                           |
| -------- | ----------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | `harmony`   | Chords, progressions, voicings, pads, harmonic layers, key/scale changes                                        | Polyphonic MIDI note edits (chords), chord/pad tracks or clips, key/scale changes                                                      |
| 2        | `rhythm`    | Drums, percussion, groove, rhythmic bass patterns, timing/swing                                                 | Drum Rack / percussion tracks, drum sample swaps, rhythmic MIDI/audio edits                                                            |
| 3        | `write`     | Melodies, vocals, songwriting, leads, general musical parts or takes                                            | Monophonic melodies, vocal takes/clips, general MIDI/audio note creation not clearly harmony or rhythm                                 |
| 4        | `sound`     | Sound design, synth/instrument patches, instrument or sample selection                                          | Synth/instrument plugin adds or patch tweaks (`Serum 2`, `Pigments`, `Kontakt`, `Simpler`, `Wavetable`), sample replacements           |
| 5        | `mix`       | Balance, EQ, compression, reverb/delay, FX chains, volume/pan/sends/mute, mix automation                        | Volume/pan/send/mute changes, audio FX added/bypassed/tweaked (`EQ Eight`, `Glue Compressor`, `Reverb`, `Auto Filter`), mix automation |
| 6        | `master`    | Master / main bus processing and loudness                                                                       | Changes on `MainTrack` / `MasterTrack` (limiter, master EQ/glue, main bus volume)                                                      |
| 7        | `structure` | Arrangement, song sections, clip placement/length, tempo, time signature, scenes, structural track adds/removes | Rearranged/added/removed arrangement clips, locators, tempo/time sig/scene changes                                                     |
| 8        | `chore`     | Housekeeping with no musical or sonic intent                                                                    | Track renames, grouping, freezing, routing changes, DAW version updates, cleanup                                                       |

## Scope

`scope` is a **single lowercase slug** (`a-z`, `0-9`, `-`; e.g. `drums`, `synths`, `bass`, `vox`, `chords`, `chorus`). Never use comma-separated lists like `mix(drums, bass, synths):`.

### Deriving scope

1. **Instrument group first:** use the Ableton group track name, stripped of DAW numbering or letter prefixes (`61 DRUMS` → `drums`, `8-SYNTHS` → `synths`, `Main Chords` → `chords`, `A-Reverb` → `reverb`).
2. **Meaningful track name fallback:** when a single ungrouped track changed and has a descriptive musical name (`Lead Vox`, `Sub Bass`, `Kick`), derive the scope from it (`vox`, `bass`, `kick`).
3. **Song section for `structure`:** when `type` is `structure` and clip edits fall under a named arrangement locator (`Intro`, `Verse`, `Chorus`, `Bridge`, `Drop`, `Outro`), use the section slug (`structure(chorus): extended build by 4 bars`).

### When to omit scope

Leave the scope out (`type: description`) whenever:

- `type` is `master` (never write `master(master):`).
- The only names available are generic or DAW defaults (`8-GROUP`, `1-Audio`, `2 MIDI`, `15-Serum 2` with no meaningful parent group).
- Two or more unrelated instrument groups changed — describe the groups in the message instead (`mix: rebalanced levels across drums and synths`).

Never write placeholder scopes such as `(none)`, `(n/a)`, `(general)`, `(all)`, `(song)`, or `(track)`.

## Examples

```text
mix(chords): added glue compression and eq tweaks to main synths
harmony(synths): reworked chorus chord progression on pigments
rhythm(drums): tightened kick and snare pattern and nudged levels
write(vox): added chorus vocal double and refined volume automation
sound(bass): tweaked serum 2 patch and swapped sub sample
structure(chorus): extended arrangement by 4 bars and bumped tempo to 126
master: added limiter and trimmed ceiling to -0.3 dB
mix: added compressor to 15-serum 2
chore: renamed tracks and froze heavy kontakt layers
```

## LLM diff context & normalization (`dit-core`)

`Repo::describe_diff` feeds the model a compact, token-capped plain-text summary built from:

- Full nested group ancestry (`SYNTHS > Main Chords`) and existing track device/instrument chains on changed tracks.
- Per-part DAW inspection (`Daw::describe_part_diff` in `dit-daw-ableton/src/diff_detail.rs`): mixer volume (dB), pan, mute, named sends (resolved to return tracks), stock device bypass and parameter before → after values, normalized plugin blob diffs (known volatile runtime state stripped at diff time; remaining opaque blob-only diffs separated into `blob_only_plugins` and omitted when concrete edits exist, or presented under a distinct low-confidence `Plugin state blobs changed` section when a diff is blob-only), clip additions/removals/rearrangements with clip and sample filenames, MIDI note shape (note delta, polyphonic chords vs monophonic line, pitch range), resolved automation target parameter names (`PointeeId` → `AutomationTarget`), and arrangement locator section names.
- Recent branch commit history (up to the last 5 commits) for song vocabulary and continuity.

`dit_core::llm::clean_response` normalizes quirky small/local model outputs without hard-failing:

- Strips `<think>…</think>` reasoning blocks, markdown fences, chatty prefixes (`Commit message:`), surrounding quotes, and trailing periods.
- Lowercases recognized `type` and `scope`, strips leading DAW track numbers from `scope`, removes placeholder scopes (`none`, `n/a`, `general`, `all`, `unknown`, `track`, `song`, `set`, or `master` on `master`), and lowercases a capitalized leading description word while preserving acronyms (`EQ`, `MIDI`, `FX`).
- Preserves cleaned non-conforming text as-is if a local model omits the prefix altogether.
