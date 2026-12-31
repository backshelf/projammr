# Changelog

All notable changes to Projammr are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-31

### Added

- An arrangement map on a set's page, and on a track with no version yet: how long the song is, where the clips sit
  and which sections it has, without opening Live.
- Earlier versions in a note's or lyrics' menu: what the text said before it was rewritten, by you, someone else or
  an AI assistant, with a button to restore it. Lyrics written before a note was shared with a track stay yours alone.
- A file can be removed from one track, collection, set or project and stay on the others, with Undo.
- An AI assistant can move a version to another track with its comments and analysis, unpin a track's primary version,
  and take a file off a track.
- The dit panel says when another computer has newer commits of the open set, with a button to get them.
- The tracks table filters by several statuses at once, with "Unfinished" to tick every status below 100%.
- A "Missing" filter on the tracks table finds tracks with no lyrics, cover, collection, labels, notes or set.

### Changed

- Deleting a file names everything else it comes off first.
- The collections table filters by several statuses at once.
- A project's activity says which versions were removed from a track, and by whom.
- An AI assistant reading a project's activity sees the lines of the notes that changed, not both whole documents.

### Fixed

- When two computers have both committed to a set, dit can combine them and push, asking which version to keep of any
  track both changed, instead of offering a retry that could never work.
- A link or saved view filtered by loudness, release date, audio or open comments opens already filtered.
- Retrying a track that failed to load, after a lost connection say, carries on from where it stopped.
- A shared collection's zip numbers each file with its own track number, so a track with no audio yet no longer shifts
  the ones after it.
- An audio check no longer suggests linking a version that was just unlinked, and names the other track by its title when
  two tracks have the same file.

## [1.0.2] - 2026-12-25

### Added

- dit for Windows and Linux beside macOS, as a system tray app with its own installers and updates.
- Branches of a set in dit and on the web: create, switch, rename and delete them, clone a set to another computer,
  and fetch and pull its saves.
- Merging and rebasing branches of an Ableton Live set, with a screen for choosing between conflicting tracks.
- Track-by-track differences between two saves, in dit and in session history.
- Commit messages suggested by a language model you choose, in dit.
- Search across tracks, lyrics, sessions, commits, plugins, samples, comments and files, with a reworked command
  palette.
- On phones: card views for tables, pull to refresh, sharing files into the installed app, and redesigned compact and
  full-screen players.
- One or many audio files dropped anywhere they make sense become versions or new tracks, reviewed before anything is
  made. A version has a label and a note, says which save of its set it was bounced from, and keeps its number for good.
- A Feedback page with every open comment in a project, unread marks, mentions with `@`, comments at a moment you type or
  pick on the waveform, and links to that moment.
- Share links with a password, a private label, a count of visits, a pause, and downloads of one track or all of them.
- A trash for tracks, collections and notes, with Undo and restore. Projects and collections can be archived.
- A project home with what is new since your last visit, what you were working on, a track list and an activity feed
  that reads as sentences, plus a Get started list for a new project.
- Pinned tracks and collections, recent work first in the sidebar and in search, and search by status, tempo and key.
- Lists export to CSV and a project's whole catalogue to a zip. Tracks and collections can be duplicated.
- A Connect dit page with the installer for your computer, and help for a forgotten password wherever you sign in.
- Your account shows the AI assistants you have let in and disconnects them.
- A set can be renamed, moved to another track or unlinked from its page, with Undo, and its page opens from every link
  to it.
- Repositories say which tracks their sets are on, how many samples are not stored, and what storing them would take.
- Installing the app on a phone, step by step, and a phone layout that holds when the phone is turned on its side.

### Changed

- An Ableton file is called a set and a bounce on a track a version everywhere in the app, in dit and in the guides. The
  API keeps `session` and `track-audio`.
- Samples a set cannot find are listed first, with what to do about them, and the files Live ships with count as library
  samples.
- An invited person joins the project as soon as they sign in or register, with no separate step to accept.
- A guest on a share link only gives a name to comment.
- Share links leave the team's own comments out unless you turn them on. This includes links made before.
- Settings has a page for each subject with its own address, opens on the few people change most, says what each one
  does in plain words, and holds your account, which had a page of its own.
- Dates, the clock and the first day of the week follow the browser's region until you choose otherwise.
- Tables open sorted by the latest work, keep the layout you left them in, and offer Undo for a bulk change.
- The queue survives a reload, play carries on down the list you started from, and clearing or replacing a queue can be
  undone.
- Every project has its own statuses, in the order you put them.
- Storage says how much is audio, attachments, images and repositories.

### Fixed

- Dates are stored in UTC whatever time zone the server runs in. Dates saved before by a server in another zone stay as
  they were.
- In a table, the arrow keys step straight over columns that cannot be selected, and Escape from a picker leaves you on
  its cell.
- A page is no longer drawn twice as it loads when the theme follows the system, which could also lose a file chosen or
  text typed in the meantime.
- Pressing Sign in, or any other submit button, before a page has finished starting up no longer reloads it with what you
  typed in the address, your password included. What you typed is kept.
- A file chosen while a page is still starting up, or just as part of it is animating in, is uploaded rather than
  ignored.
- A project you cannot open no longer fills the sidebar with loading errors.
- Two people editing a note no longer lose text: a conflict keeps both and asks which to use.

## [1.0.0] - 2026-11-27

### Added

- Projects that organise music as collections, tracks and sessions, with user-defined statuses, labels, track
  relations and attachments, and a command palette that searches everything in a project.
- Filterable, groupable, sortable lists with saved views, a board view and bulk edits.
- Cover art for every project, collection and track, which also sets the accent colour of the pages around it.
- Several audio versions per track, each measured on upload for loudness, true peak, tempo, key, sections, spectrum
  and clipping, with comparison between versions and duplicate detection.
- A persistent player with a queue, a live loudness meter and timecoded comments pinned to the waveform.
- The Lab: speed and pitch, EQ, compression, reverb and audition modes, with match EQ against another version and a
  bounce that downloads a 24-bit FLAC locally with an opt-in upload to the track.
- dit, a desktop app that watches your Ableton Live project folders, turns every save into a revision, and pushes
  them to your Projammr account.
- Session history that diffs any two saves, a work heatmap and a plugin inventory.
- A notebook with encrypted notes and lyrics, showing syllable counts, rhyme marks and rhyme and synonym lookups.
- Project members with roles, invites by email, ownership transfer and an activity feed.
- Share links for tracks and collections, as a frozen snapshot or connected to the live sequence, with guest
  comments, optional downloads and expiry.
- Background jobs with live progress, retry and cancel.
- An MCP endpoint so an AI client can read and write a project over OAuth, and an OpenAPI description of the whole
  API browsable at `/api/docs`.
- Installation as a PWA, and self-hosting with Docker.
- Bringing projects into dit: the app's window and `dit backfill` find your existing Ableton project folders, match
  their sets to sessions and tracks, and push their history to your account, resuming where they stopped.
- Machines: each Mac running dit registers under a name, listed in Settings › Devices where you can rename or remove
  it, and across the instance in Instance › Machines. Saves, commits and time are attributed to the machine that made
  them.
- Rejections shared through the hub: a backup or set you reject on one machine stays rejected on your others.
- dit updates itself from GitHub releases.
- Pluggable S3-compatible object storage (Cloudflare R2, AWS S3, MinIO) backing media, images, spectrograms, and dit
  objects, with a resumable local-to-S3 migration CLI (`dist/scripts/migrate-storage.js`) and streaming multipart
  uploads.
- Ableton Live extension (`extensions/ableton/`) for in-DAW commits, notes, and syncing timecoded comments to Live
  locators.
- Dedicated `dit` documentation section (`/docs/dit/`) and GitHub Pages deployment at
  `https://backshelf.github.io/projammr`.

### Removed

- The scanner, its upload routes and its `/scanner/` page on the site, replaced by dit and `/dit/`.
