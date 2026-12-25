# Feature ideas from the fixers, uncurated

For the final report. Pick the best, say who each helps and its rough size. The owner's bar for AI: only an obvious
improvement or something genuinely imaginative (dit's commit messages are the example), and never generated audio, images
or video.

## Sidebar, project menu, palette, search (wave 1)

1. **Listen to the joins.** On a collection, play only the last ten seconds of each track into the first ten of the next, all the way down the running order.
   - Helps: anyone sequencing an EP or album, who today has to scrub to the end of every track to hear one handover.
   - Cheap because: the running order is already read (`apps/client/src/components/track/running-order.ts`), the player already has a queue and a preload path (`apps/client/src/components/music-player/player-engine.ts`), and a collection already plays as one thing (`use-playback.ts`). It needs a queue item that can start and end partway.
   - Size: M.

2. **Suggest a running order.** Order a collection so key, tempo and loudness move gently from one track to the next, shown beside the current order and applied only if you like it.
   - Helps: the same person, at the point where there are twelve songs and no idea where to start.
   - Cheap because: the collection page already works out every track's key, tempo and loudness (`apps/client/src/components/collection/CollectionKeys.tsx`, `CollectionTempo.tsx`, `apps/client/src/components/loudness/CollectionLoudness.tsx`). It is arithmetic, no AI needed.
   - Size: S for the suggestion, M with a before and after to listen to.

3. **Offer the missing sample from another set.** When a sample is missing, look for the same file name in the saved objects of the project's other sets and offer that copy to download.
   - Helps: whoever opens a year-old set and finds six samples gone. The sidebar now says how many are missing; this is the next question.
   - Cheap because: pushed sets already store their samples by content, and one can be fetched by hash (`apps/server/src/db/queries/sample-objects.ts`). It must check that the reader may see the set it came from, and say that a matching name is not proof of the same sound.
   - Size: M.

4. **Find what sits next to this track.** In the palette, "goes with Low Tide" lists the project's tracks in a related key at a nearby tempo.
   - Helps: people building a live set or a medley, or looking for an unfinished idea to join to this one.
   - Cheap because: the palette already holds every track's key and tempo in the browser (`apps/client/src/components/command-palette/palette-data.ts`) and already takes typed commands with an argument (`command-palette/prefix/`).
   - Size: S.

## Comments and feedback (wave 2)

1. **Listen through the notes.** One button on Feedback plays the open comments in order: each starts four seconds before its moment with the comment on screen, and a key resolves it or moves on.
   - Helps: the mix engineer sitting down with thirty notes across eight songs, who today opens each one.
   - Cheap because: open threads already come as one list with version and time (`apps/server/src/db/queries/feedback.ts`), and the player can already start any version at a moment (`playAt` in `apps/client/src/components/music-player/player-store.ts`).
   - Size: M.

2. **Notes as markers in the set.** Download a version's comments as a MIDI file or text list with one marker per note, to lay beside the song in Live.
   - Helps: whoever works through feedback in the DAW with the browser closed.
   - Cheap because: a version already knows its comments' times and the set it was bounced from (`bouncedFrom` in `apps/server/src/db/queries/track-audios.ts`), and the tempo is on the track. A set with tempo changes needs its tempo map.
   - Size: M.

3. **Loop what a comment is about.** Give a comment an end as well as a start, "1:12 to 1:20", and following it loops that stretch.
   - Helps: anyone saying "this fill" or "the whole pre-chorus", where one moment is not the thing they mean.
   - Cheap because: a comment's time is one column and one chip (`apps/server/src/db/schema/comments.ts`, `apps/client/src/components/comments/TimeChip.tsx`). The player has to learn to loop part of a file.
   - Size: M.

4. **Where everyone stops.** On a version, shade the waveform where comments gather across all versions of the song, lined up in time.
   - Helps: the artist wondering which part keeps bothering people, mix after mix.
   - Cheap because: every version's comments now arrive together (`getCommentsForTrack` in `apps/client/src/actions/comments.ts`), and two versions can already be aligned (`alignFeatures` in `packages/dsp/src/offline.ts`).
   - Size: S.

5. **"Ready for ears."** Ask named members for notes on one version; it sits in their Feedback until they comment or press "No notes".
   - Helps: the person who posts v5 and cannot tell silence from "sounds good".
   - Cheap because: Feedback is already a per-person list with a count (`apps/client/src/modules/project/feedback.tsx`), and picking a member by name exists (`apps/client/src/components/comments/MentionInput.tsx`).
   - Size: M.

## Uploads and versions (wave 1)

1. **A drafted note for each bounce, from what changed in the set since the last one.** "Vocal up 1.5 dB, new reverb on the snare, bridge 4 bars shorter", offered as the version's note for a person to keep or change.
   - Helps: whoever bounces often, and everyone who opens v7 wondering what is different.
   - Cheap because: a version knows the exact save it was bounced from (`bouncedFrom`, `apps/server/src/db/queries/track-audios.ts`), two saves can already be compared in detail (`GET /api/sessions/{id}/deep-diff`, `packages/session-diff/src/deep-diff.ts`), dit already turns a set diff into a sentence (`dit_core::llm`), and versions now have a note to put it in (`VersionWordsDialog.tsx`).
   - Size: M. It can start with the commit messages between the two bounces and no AI at all.

2. **Go through the old version's comments on the new one.** When v4 arrives, list v3's open comments at the matching moments of v4; tick each off as fixed, or carry it over.
   - Helps: the mix engineer after every round of notes, and the artist checking they were heard.
   - Cheap because: comments hold a position and a resolved state (`apps/server/src/db/schema/comments.ts`), and any two versions are already lined up in time, so a moved intro does not throw the positions off (`offsetMs` from `alignFeatures`, `apps/server/src/db/queries/track-audios.ts`).
   - Size: M.

3. **See what is playing in the set at a comment's timecode.** "Too harsh at 1:52" shows the tracks with a clip at that moment in the set the bounce came from.
   - Helps: the producer turning somebody's words into the right channel, most of all in a big set.
   - Cheap because: the link from bounce to save exists, and the detailed diff already reads clips with their place in the arrangement (`packages/session-diff/src/deep-diff.ts`). Tempo changes and a bounce that starts partway in need care.
   - Size: L.

4. **"Needs a new bounce" on the project home.** The tracks whose set has moved on since their latest version, oldest first.
   - Helps: anyone about to send an album round, who would otherwise share last week's mix.
   - Cheap because: the count of newer commits is now worked out per version (`newer` on `bouncedFrom`), and the home page already has sections of this shape (`apps/client/src/components/project-home/QuietSection.tsx`).
   - Size: S.

5. **Listen blind to two versions.** Compare with the names hidden and the loudness matched, pick one three times, then see which it was.
   - Helps: anyone deciding whether v9 is better than v8 or only louder.
   - Cheap because: switching between two versions in place already works (`apps/client/src/components/track-audio/AudioCompareControls.tsx`), and every version has a measured loudness.
   - Size: S.

## First run and connecting dit (wave 2)

1. **Watch dit arrive.** The Connect dit page ticks its steps by itself: signed in, "Studio Mac is connected", folder tracked, first save received, then a button to the set.
   - Helps: whoever is standing at the studio computer with the browser open beside dit, wondering whether it worked.
   - Cheap because: Settings already keeps a list of machines fresh in the browser (`apps/client/src/components/settings-hub/devices/machine-poll.ts`), and the page's steps are already one list (`apps/client/src/components/dit/DitSetup.tsx`).
   - Size: S.

2. **Invite someone to one track.** Pick a track while inviting; accepting the invite opens that track, ready to play, instead of the project's front page.
   - Helps: a singer or mix engineer invited for one song, who today lands on a page of twelve and has to work out which one was meant.
   - Cheap because: an invite is one row with its own page (`invites` in `apps/server/src/db/schema/projects.ts`, `apps/client/src/components/auth/InviteFlow.tsx`), so it needs one more column and a different address at the end.
   - Size: S.

3. **Join up the bounces from before dit.** When a set is first tracked, look at the versions uploaded by hand and offer "v3 was probably bounced from Tuesday's save", for a person to accept or refuse.
   - Helps: everyone who starts with Upload audio and adds dit later, whose early versions otherwise never know which set they came from.
   - Cheap because: a version can already point at the save it was bounced from (`bouncedFromSaveId`, `apps/server/src/db/queries/track-audios.ts`), and sets are already matched to tracks by name (`apps/client/src/components/project-home/unassigned-helpers.ts`). The upload would have to keep the file's own date, which the browser gives it.
   - Size: M.

## Notebook and lyrics (wave 1)

1. **Tap your lyrics in time with the bounce.** Play the track and press a key as each line starts; the lyrics then follow along in the player, and export as an .lrc file.
   - Helps: anyone preparing a release, and singers learning a song from the latest version.
   - Cheap because: lyrics are already linked to a track, the player knows its position (`apps/client/src/components/music-player/`), lines are already read one by one (`packages/media/src/block-text.ts`), and there is an export dialog to add a format to (`apps/client/src/components/notebook/ExportNoteDialog.tsx`).
   - Size: M (needs somewhere to keep a time per line, encrypted with the note).

2. **Show where a verse does not scan like its twin.** Compare Verse 2 with Verse 1 line by line and mark the lines whose syllable counts differ.
   - Helps: writers fitting new words to a melody that already exists.
   - Cheap because: syllables per line and per section are already worked out in the editor (`packages/ui/src/components/block-editor/lyrics/analysis.ts`, `SectionStats`).
   - Size: S.

3. **Mark rhymes you have already used.** In the rhyme menu, flag a word that already ends a line in another of your lyrics, with the song's name.
   - Helps: anyone writing an album who keeps reaching for the same pair.
   - Cheap because: the rhyme menu already groups and badges its rows (`packages/ui/src/components/block-editor/lyrics/suggestions.tsx`) and the server can already decrypt the reader's own notes (`apps/server/src/db/queries/notes.ts`). It must only ever look at notes the reader may open.
   - Size: M.

4. **Earlier versions of a note.** Keep the last few saved texts of a note, encrypted like the note itself, with a way to look at one and bring it back.
   - Helps: someone who cut a verse last week and wants it back, and makes "Keep mine" and "Use the other version" safe to change your mind about.
   - Cheap because: every save already carries a version number, and notes already have their own encryption and key rotation (`apps/server/src/db/queries/notes.ts`, `notes-key-rotation.ts`).
   - Size: M (one new table, which key rotation has to cover).

5. **Lyrics on a share link, off unless the sharer turns them on.** The listener reads the words while the track plays.
   - Helps: sending a demo to a singer or co-writer who has no account.
   - Cheap because: share links already hold per-link switches for comments and downloads (`apps/server/src/db/schema/`), and lyrics already render read-only without the editor (`apps/client/src/components/editing/ReadOnlyBlocks.tsx`).
   - Size: M.

## Player, queue, compare and the Lab (wave 2)

1. **Send what you did in the Lab as a note.** Turn the Lab's current settings into a comment at the playhead: "Try +2 dB at 3 kHz, less low end, 2% faster", with a link that sets the Lab the same way for whoever opens it.
   - Helps: someone who can hear what a mix needs but is not the one with the set open.
   - Cheap because: the settings already read out in words (`labSummary` in `apps/client/src/lib/dsp/bounce-name.ts`), the Lab takes a whole settings object at once (`apps/client/src/lib/dsp/lab-settings.ts`), and comments already hold a moment.
   - Size: M (the comment has to keep the settings).

2. **Check it everywhere.** One button plays the same ten loudest seconds through each audition in turn, phone, laptop, car, mono, naming each as it goes, then puts the Lab back as it was.
   - Helps: the last listen before a mix is sent out.
   - Cheap because: every audition is one table with the change that turns it on (`apps/client/src/lib/dsp/lab-auditions.ts`), and the waveform is already measured.
   - Size: S.

3. **Carry on listening on my phone.** Show a code beside the queue; scanning it opens the same queue on the phone, paused at the same second.
   - Helps: anyone going from the studio to the car with a mix to check.
   - Cheap because: a queue is already saved as plain ids and rebuilt with whatever the person may still open (`player-storage.ts`, `queue-restore.ts` in `apps/client/src/components/music-player/`).
   - Size: M (the ids need a short-lived place on the server, for the same account only).

## Collections, statuses, creating and deleting (wave 1)

1. **Delivery folder for a finished release.** One zip of a collection's chosen versions named `01 Title.wav` in running order, with the running order, ISRCs and UPC beside them, and a warning first for a missing code or a lossy version.
   - Who and when: whoever sends the record to a mastering engineer or a distributor, who today downloads and renames each file by hand.
   - What makes it cheap: `apps/server/src/lib/zip.ts` already streams large zips, `apps/server/src/lib/project-export.ts` has the running orders and CSV, and every track has a primary version.
   - Size: M

2. **Split the running order into sides.** Drop a "Side B" line anywhere in a collection's order and see the minutes on each side, with a warning past a limit you set for vinyl or tape.
   - Who and when: anyone pressing a record or dubbing a cassette, while they are still moving tracks around.
   - What makes it cheap: `getTrackAudioDurations` in `apps/server/src/db/queries/collection-audio-summary.ts` has every length, and the order can now be dragged and is saved whole through `setCollectionOrder`.
   - Size: M

3. **Paste a track list, get the tracks.** Paste "1. Low Tide / 2. Outro" into a new collection and it makes the tracks, numbered, matching the titles that already exist.
   - Who and when: a new user whose album plan is in a notes app, on their first evening.
   - What makes it cheap: adding tracks to a collection now numbers them in order, and the table already parses pasted rows (`apps/client/src/components/tables/tsv.ts`, `new-row.ts`).
   - Size: S

4. **How long a song has been sitting there.** A quiet "in Mixing for 7 weeks" on a track, and on the board the longest-waiting card first if you ask for it.
   - Who and when: someone with twenty unfinished songs deciding which to finish or shelve.
   - What makes it cheap: every status change is already in the activity log with its from and to (`apps/server/src/db/schema/activity.ts`, `recordActivityDiffs` in `apps/server/src/entities/track/queries.ts`).
   - Size: S to M

## The trash (wave 2)

1. **"You can bounce this one again."** In the trash, mark a version whose Ableton save is still kept ("from save 41 of
   Halogen.als"), so it is safe to let the audio go; one that came from no save gets the louder warning.
   - Who: anyone emptying the trash to get under the storage cap.
   - Cheap because: dit's bounces already say which save they came from, and the trash already lists each item
     (`apps/server/src/db/queries/trash.ts`, `apps/client/src/components/trash/trash-row.ts`).
   - Size: S.
2. **What each deleted track would free.** A size on every row of the trash, and "delete its files too" in the last
   confirm. Today its files count while it is there and stay in Files afterwards, so emptying the trash frees nothing.
   - Who: a project at its storage limit.
   - Cheap because: the storage queries already add up files, and the trash knows which files only it still holds
     (`apps/server/src/db/live-views.ts`, `apps/client/src/components/trash/TrashList.tsx`).
   - Size: M.

## Lists, tables and the board (wave 1)

1. **Listening pass.** Play the rows of the table you are looking at, one after another, each from its loudest stretch, with number keys to give it a status and an arrow to move on.
   - Helps: someone with ninety demos at "Demo" who has not decided anything about them in a year. An evening's listening ends with every row sorted.
   - Cheap because: every analysed version already stores a loudness curve to find the loudest stretch (`loudnessCurve`, `apps/server/src/db/schema/tracks.ts`), the player has a queue (`apps/client/src/components/music-player/player-queue.ts`), and a table already knows its filtered rows and can save a status in place (`apps/client/src/components/tables/use-row-actions.tsx`).
   - Size: M.

2. **"This set looks like it belongs to Low Tide."** For a set on no track, name the track whose sets share the most of its samples, with the shared files listed as the reason and one press to attach it.
   - Helps: anyone who has just brought hundreds of old sets in and faces a long unassigned list, where the file names alone do not say which song each one is.
   - Cheap because: which samples each set uses is already stored (`apps/server/src/db/schema/session-samples.ts`), and the unassigned list already exists to put the answer in (`getUnassignedSets`, `apps/server/src/entities/project/queries.ts`). Samples used in many sets, such as a favourite kick, have to count for little.
   - Size: M.

3. **Compare two sets side by side.** Tick two near-identical rows in the sets table and see what differs: tracks, devices, tempo, length.
   - Helps: the person choosing between "mix 3", "mix 3 fixed" and "mix 3 fixed FINAL" without opening three Ableton files.
   - Cheap because: the comparison already exists for two saves of one set (`packages/session-diff/src/index.ts`, and the track's Studio drawer draws it), and the bulk bar is the place to offer it (`apps/client/src/components/tables/BulkActionsBar.tsx`). The server only compares saves within one set today.
   - Size: M.

## Project home and activity (wave 2)

1. **Play what is new.** One button on New queues every version that arrived since your last visit, newest of each track, and leaves each one marked as heard as it finishes.
   - Helps: a bandmate or manager on the bus after a session week, who today opens five tracks one by one.
   - Cheap because: the server already answers one newest version per track since a date (`getNewVersions`, `apps/server/src/db/queries/track-audios.ts`), the rows already turn into player items (`apps/client/src/components/project-home/playable.ts`), and the player has a queue.
   - Size: S, or M with "heard" kept.

2. **Leave yourself a line for next time.** After a save, write "redo the bridge vocal, try 122 BPM"; it shows on that track's Continue row until you save again.
   - Helps: anyone who comes back to a song after two weeks and spends the first half hour working out where they were.
   - Cheap because: Continue already has one row per track with the set it was last saved in (`apps/server/src/entities/project/recent-work.ts`, `ContinueRow.tsx`), and a save already carries a date that says when the line is out of date.
   - Size: S (one small table).

3. **Hear a song grow up.** On a track, play the same ten seconds from every version in order, first idea to latest, with the dates going by.
   - Helps: the artist deciding whether the song has got better or only longer, and anyone telling the story of a release.
   - Cheap because: versions never change number, every one keeps its audio, and two versions are already lined up in time for Compare (`apps/client/src/components/track-audio/AudioCompareControls.tsx`).
   - Size: M.

4. **What we did this month.** A page for any stretch of the project's past, written from the activity: tracks started, tracks that changed status, versions made, days worked, ready to print or copy into an email.
   - Helps: someone reporting to a label, a funder or the rest of the band.
   - Cheap because: the feed already groups saves and versions by day and names everything (`apps/server/src/db/queries/project-feed.ts`), and the wording is one module (`apps/client/src/components/activity/wording.ts`).
   - Size: M.

## Members, invites, sharing (wave 2)

1. **Ask which one.** A share link with two versions of a track and a question from the sharer ("Which bridge?"); each guest flips between them at the same moment and picks one, with a line on why.
   - Helps: an artist stuck between two mixes who wants five friends' answers without five different message threads.
   - Cheap because: a snapshot already names exact versions (`apps/server/src/db/schema/sharelinks.ts`), switching between two versions in place already works in the app (`apps/client/src/components/track-audio/AudioCompareControls.tsx`), and a guest already has a name to answer under (`apps/client/src/components/share/ShareIdentity.tsx`).
   - Size: M.

2. **Copy a link to this reply.** On a guest's comment, "Copy link for Gus" gives the share address that opens at that comment, ready to paste into whatever chat the link was first sent in.
   - Helps: whoever answers a guest's note and has no way to tell them, since guests have no email or notifications.
   - Cheap because: a guest's comment now records the link it was made through (`sharelinkId`, `apps/server/src/db/schema/comments.ts`), and the share page can already jump to a comment and its moment (`jumpToComment`, `apps/client/src/components/share/ShareRoom.tsx`).
   - Size: S.

3. **"You last heard v3."** When a guest comes back to a link that follows the current version, say which version they heard last, and list their own notes from it beside the new one.
   - Helps: the mix client on round four, who opens the same link again and cannot tell whether anything has changed.
   - Cheap because: a visit is already reported once per tab (`apps/client/src/components/share/ShareVisit.tsx`), so the last version heard can stay in the guest's own browser, and guests already read back their own comments (`apps/server/src/db/queries/sharelinks.ts`).
   - Size: M.

4. **Sign-off on a link.** An "I'm happy with this" button for a guest, per track, tied to the exact version they heard. The link's row then reads "Approved by Mia, v5".
   - Helps: a mix engineer or producer who needs a clear yes before mastering, and proof later of which version got it.
   - Cheap because: the link list already has a line of facts per link (`shareLinkOptions` and `openedLabel`, `apps/client/src/lib/share-links.ts`), and version numbers never change.
   - Size: S to M (one small table).
