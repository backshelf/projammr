# What happened to each finding so far

Written by the fixers. "On master" has passed the full gates; anything on a branch still has to be merged and checked.

## Wave 1, on `master`

- `nav-1` fixed (31db19e9): The sidebar, dock and palette now follow the project the open page belongs to instead of the cookie read at the first load.
- `realwork-2` fixed (430f0d5d): Recent tracks are ordered by the newest of last save, edit or audio version, and the row's hover text says when the set was last saved.
- `organise-18` fixed (f55693aa): The project menu has Project settings and Members, the project home has a Project settings button, and the status picker links to Manage statuses (labels already had this link).
- `firstrun-16` fixed (4abdf248): Help and docs is in the account menu, palette and About, and dit's empty pages link to their docs page.
- `nav-17` fixed (f55693aa): The project menu and the phone sheet show covers, a tick on the current project and All projects.
- `nav-19` fixed (48c41daf): Tracks and collections can be pinned from their page or row menu; pins are per user, lead the sidebar and palette, and use a small new pins table (b7c7f653, migration regenerated as 20261225081815_pins in 4bb025bb).
- `nav-23` fixed (1592e23a): Row menus, tooltips and the account menu show the shortcut for what they do.
- `nav-24` fixed (6b15cf55): The shortcuts list has a filter and puts the current page's own keys first.
- `nav-37` fixed (d0eaa362): An unknown address now shows the app's own Not found page with Back to projects.
- `listen-40` fixed (48c41daf): Sidebar tracks have a play button on hover or focus and the tables' right-click menu.
- `nav-18` fixed (f55693aa): The action is called New project in the project menu, the phone sheet and the projects page.
- `nav-22` fixed (48c41daf): Sidebar tracks and collections and the home page's track rows open the tables' menu on right-click, with status for editors.
- `nav-38` fixed (e778eed6): The sidebar says how many samples are missing and opens the samples page showing them.
- `nav-40` fixed (4a025366): The theme toggle has no key by default and offers Undo when it runs.
- `nav-41` fixed (1592e23a): The sidebar and details rail buttons show the key for the reader's own platform, Ctrl on Windows.
- `realbrowse-20` fixed (430f0d5d): The sidebar list is labelled Recent tracks, so it no longer reads as the whole list.
- `nav-2` fixed (22a3bda5): Settings results in the palette are keyed by where they sit in the settings hub, so each one is found and opened correctly.
- `nav-10` fixed (c4ca88cf): Search and commands work in the sidebar's project from any page, phone included.
- `nav-13` fixed (ab113052): Similar spellings are only offered when nothing holds the words that were typed.
- `nav-14` fixed (17e186b2): The palette offers every destination, including members, statuses, labels, devices and profile, and Sign out.
- `daw-6` fixed (70c3f958): A set's comments show in the studio drawer, and a comment result opens the drawer on that comment.
- `daw-11` fixed (3ecc090c): The palette and the notebook filter search the whole text of the reader's own notes.
- `nav-11` fixed (3ecc090c): Titles in the reader's other projects are listed below this project's results, with the project named.
- `nav-15` fixed (f9dae0c0): The palette shows typed commands by example before anything is typed.
- `nav-16` fixed (ab113052): Search finds tracks by status, tempo and key.
- `listen-38` fixed (f9dae0c0): Audio files and attachments have their own Files heading and filter instead of sitting under Notes & Comments.
- `realbrowse-7` fixed (f9dae0c0): The palette opens on recent work and lists each action once.
- `realbrowse-13` fixed (f7c51c71): Tables and the palette mark the matched words, and a table row says 'in ISRC' when a hidden field it carries holds the word, or 'match not shown' when the field is not known (reworded in the merge, 4bb025bb).
- `phone-33` fixed (f9dae0c0): Recent work leads on phones too, New note is listed once, and files have their own group.

## Wave 1, on `master`

- `listen-1` fixed (05297194): The versions list has no ticks any more: removing a version is its own menu item, and it asks first, naming the version and how many comments go with it.
- `firstrun-4` fixed (05297194): Audio dropped on the track page becomes the next version, and audio dropped on Attachments asks whether it is a bounce or a stem.
- `firstrun-5` fixed (e6afc267): One or many audio files can be dropped or picked on Tracks, a collection and the project home, and are reviewed as one track each before anything is made.
- `firstrun-6` fixed (05297194): The dashed box is a real drop zone: a dropped file becomes v1, and a click opens the file picker.
- `firstrun-10` fixed (fb88b453): A track carries its own key and tempo, editable with or without a set, and a typed value wins over the set's and the detected one.
- `listen-7` fixed (05297194): A New version button sits under the waveform, and the version menu and the overflow menu both start with Upload new version.
- `listen-9` fixed (05297194): The page moves to a new version when it was on the primary, and otherwise shows a message with View it.
- `listen-16` fixed (303197e4): Version numbers are permanent: deleting one leaves a gap, and the number is never used again.
- `phone-6` fixed (e6afc267): The phone + sheet has Upload Audio, which makes a new track or adds the file to an existing one, starting from the track that is open.
- `firstrun-7` fixed (05297194): Every action in the versions window applies at once, and Done is its only closing button.
- `firstrun-8` fixed (a6cd49f9): Every drop zone checks a dropped file against what it takes and refuses the rest by name, with the formats it does take.
- `listen-17` fixed (05297194): Versions have a label and a note, shown on the page, in the version menu and in the versions window; reordering by hand was left out because numbers are now permanent.
- `listen-18` fixed (05297194): A file dropped outside every drop zone is taken by the page when it can use it, and never opens in the app's place.
- `listen-21` already-fixed (cab8b775): The failed row already keeps the file and shows the reason with Retry and Dismiss since #129.
- `listen-22` fixed (094429f4): Versions are left out of a track's attachments, and on a session the file wears its version number and its delete prompt says the version and its comments go too.
- `listen-36` fixed (05297194): A version nothing will measure reads Not analysed with an Analyse now button for editors, also after a failed analysis.
- `listen-39` fixed (05297194): Each version in the menu has a line for its full name and a second for loudness and date, with the time for the last week's.
- `phone-8` fixed (303197e4): The versions window lists every version, whether or not its file is also an attachment.
- `realwork-11` fixed (05297194): The version says how many commits its set has gained since the bounce, linking to the comparison.
- `realwork-12` fixed (05297194): A version names the set it came from, with the commit message only when a person wrote one.
- `realwork-34` fixed (c23dbcf1): The tracks table shows detected key and tempo faintly, sorts by what it shows, and filters by both.
- `listen-45` fixed (a1f935a7): The two times under the wave are there before playback too, so Play moves nothing.
- `realwork-13` fixed (05297194): The version's date follows its filename under the waveform.

## Wave 1, on `master`

- `daw-1` fixed (b18a1848): A conflict keeps the typed text and offers Keep mine, Use the other version and Copy my text; leaving the note keeps it in memory, and a reload or closed tab is warned about first.
- `daw-2` fixed (b18a1848): The editor stays editable during a conflict, so keys keep going into the note.
- `daw-12` fixed (abc82579): The desktop lyrics editor has Rhymes and Synonyms buttons showing their keys, and an empty lyric's placeholder names them.
- `daw-21` fixed (b18a1848): A failed save retries when the connection or the tab comes back and on a growing delay, and says it is offline.
- `daw-13` not-done (b18a1848): The menu item now says 'Use as a track's lyrics…', but attaching a non-lyric note needs several notes per track, which is an owner decision and a schema change.
- `daw-22` not-done: wave 2 trash
- `daw-23` fixed (b18a1848): Unlinking your own lyrics says they are still in your notebook and offers Undo; unlinking someone else's or an authorless note asks first.
- `daw-31` fixed (7f12f1ab): Titles and previews skip section names; notes already saved get the new title at their next save.
- `daw-33` fixed (b33c19b2): From the notebook the dialog starts on the current project, leaves out projects you can only view, and disables tracks that already have lyrics; the track flag is in 27baf918.
- `daw-34` fixed (b18a1848): Copy reads the text on screen, and Export or print offers a .txt file or printing to PDF, with or without section names; the printed page has not been seen in a browser.
- `phone-12` fixed (95d26110): The redirect to the latest note waits until hydration has settled the real viewport.
- `phone-13` fixed (b18a1848): A new note opens with the cursor in it; whether iOS also raises the keyboard has not been checked on a device.
- `daw-30` fixed (b18a1848): A new note has a Lyrics / Plain switch at the top, and the gutter has a heading that explains its numbers and letters.
- `daw-32` fixed (b18a1848): The tab title follows the note's title, and the sidebar reloads its notes when one is created or retitled; the sidebar part is in a6d35bb8.

## Wave 1, on `master`

- `organise-2` fixed (3194f35c): Remove from collection is offered above Delete in the row menu, the phone sheet and the bulk bar.
- `organise-3` fixed (3194f35c): Move up and Move down send the whole running order, so an unnumbered collection moves correctly.
- `organise-4` fixed (3194f35c): Tracks are numbered as they are added to a collection, and rows can be dragged into order.
- `organise-5` fixed (76f57673): Every project now has its own editable copy of the default statuses, and tracks in use were moved to those copies by a migration.
- `organise-6` fixed (76f57673): A status can be added without picking a colour, and the form shows none as picked.
- `organise-17` fixed (3194f35c): The delete dialogs say what goes with the item and that Archive exists; the trash itself is wave 2.
- `firstrun-12` fixed (effc52b0): An empty collection offers adding an existing track beside making a new one.
- `organise-11` fixed (6e959d0f): A half-filled create form is kept if you leave and come back, until the tab is closed or reloaded.
- `organise-19` fixed (c8918bfd): Lists have Export CSV on desktop (current filters, sort and columns), and a project's settings have Export, a zip of the whole catalogue without audio.
- `organise-28` fixed (0d91e84e): Collections and projects can be archived and brought back, from their pages, the lists and the project's settings.
- `organise-29` fixed (7e356035): Tracks and collections can be duplicated from their pages, the row menu and the bulk bar, and a track's copy can be linked to its original.
- `organise-32` fixed (21afef7f): A code that does not read as an ISRC, ISWC or UPC shows a hint under it, and only a valid ISRC or UPC is drawn as a barcode.
- `firstrun-9` fixed (6e959d0f): Track position only shows when a collection is chosen, and is saved with it.
- `firstrun-25` fixed (3194f35c): A collection can be deleted from its own page.
- `firstrun-27` fixed (6e959d0f): Add link shows no errors before you type and accepts an address without https://.
- `firstrun-28` fixed (6e959d0f): The New track form marks the title as required and folds the release details away; the audio upload in the form is fixer B's.
- `listen-42` fixed (21afef7f): The panel is now Overall progress with its percentage, and the finished-track count is a separate line under the bar.
- `phone-26` fixed (6e959d0f): Creating a track from inside a collection starts with that collection chosen.
- `realbrowse-40` fixed (4f99bd60): Label settings show how many tracks, collections and sets use each label, and the track count opens the track list filtered by it.
- `organise-33` fixed (76f57673): Statuses are ordered by hand, separately from their completion percentage.
- `firstrun-33` fixed (21afef7f): The rail reads Add ISRC, Add ISWC and Add UPC.

## Wave 1, on `master`

- `realbrowse-1` fixed (155051c8): Lists open with the most recently worked on first (edit, save or new version), the header shows that order, and a collection's tracks open in running order.
- `firstrun-3` fixed (b7dfcb46): The add-row form clears and keeps focus as soon as a row is sent, so the next title is not lost; a row that fails comes back or offers Try again.
- `organise-12` fixed (5f1f37c0): Leaving an inline title or property field saves it, and Escape puts the old value back.
- `organise-14` fixed (778a435a): Each table reopens with the columns, order, widths, sort, grouping and list or board it was left with, and Make this my default applies it to every project.
- `organise-15` fixed (b7b35d9d): A search or filter with no matches says so, names what was searched and offers to clear it, instead of saying there are no tracks yet.
- `realbrowse-3` fixed (7e8fe843): The toolbar and the column headers stay in view while a table scrolls.
- `organise-13` fixed (71d1d3d5): A hovered row shows an Open in side panel button beside its title; clicking an editable cell still selects it, which is the documented rule.
- `organise-22` fixed (71d1d3d5): Fewer columns show by default, the right edge fades while more lie past it, and chips fit their cells; the column half is in 155051c8.
- `organise-23` fixed (83faa974): Saved views can be renamed and updated to the current layout, and the toolbar names the view a table is on.
- `organise-24` fixed (b397233b): Tracks filter by key, BPM, LUFS, release date and missing audio, sort by artist and group by collection; the Collections column itself is still not sortable, as grouping and filtering cover it.
- `organise-25` fixed (5d1ed817): A bulk change to status, priority, labels or a field offers Undo for every row, and the selection stays for the next change; adding to a collection in bulk has no undo.
- `organise-26` fixed (5d1ed817): A selection can become a new collection or get a new label on the spot, and Set field also covers artists and release date; New collection needs ticked rows, not Select all matching.
- `organise-36` fixed (198cbd63): Empty details in the side panel can be filled in there; key and BPM come from the audio and the set, so they stay read-only.
- `organise-37` fixed (bbc4cf4a): The Columns list grows to the window's height, fades where it goes on, and columns can be dragged into order.
- `organise-38` fixed (7883e705): Board columns can add a card, and cards have the row menu.
- `realbrowse-4` fixed (bade94c4): Going back to a long list returns to the same rows and scroll position.
- `realbrowse-5` fixed (71d1d3d5): Chips shorten to fit their cell and the overflow count opens the rest.
- `realbrowse-12` fixed (b7b35d9d): The search field shows a spinner and the old rows dim while results are on their way.
- `realbrowse-17` fixed (155051c8): Collections show how many tracks they hold, how many are finished and when they were last worked on.
- `realbrowse-21` fixed (155051c8): The sets table leads with name, last activity and track, shows the folder under the name, and hides the DAW column when there is only one.
- `realbrowse-24` fixed (198cbd63): The side panel leads with the last save and recent activity, leaves out empty and repeated fields, and folds the missing ones into Add details.
- `realbrowse-25` fixed (7883e705): The board has a Sort menu, loads more as a column scrolls, and starts with the most recently worked on (155051c8).
- `realbrowse-26` fixed (7883e705): Board column names stay in view because each column scrolls on its own; on a phone the status tabs stay at the top.
- `realbrowse-28` fixed (9547a395): A collection of more than 20 tracks links to All tracks filtered to it, which has filters, grouping, saved views and the board; # is hidden when no track is numbered (155051c8).
- `realwork-3` fixed (155051c8): Lists show Last activity by default and the old column is renamed Details edited and hidden; the track, collection and set pages use the same name (2dc0b2eb).
- `realwork-14` fixed (2dc0b2eb): The track page counts sets and saves as the lists do; commits are counted only in the history tab, which still includes the import commit because it is listed there.
- `realwork-35` fixed (2dc0b2eb): Closing the drawer a set's link opened goes back to the page the link was on; the track's title in the drawer closes it onto the track instead.
- `nav-21` fixed (71d1d3d5): The row menu says Open for the page, first, and Open in side panel for the preview.
- `organise-21` fixed (ec833a18): A title can be renamed in its cell with Enter, F2 or a double click beside the title; the title itself stays a link.
- `realbrowse-22` fixed (155051c8): The count of tracks inside a set is now headed DAW tracks.
- `realbrowse-27` fixed (7883e705): Board cards show the collection and last save, leave out the project's own artist, and draw priority as a small chip.
- `realbrowse-33` fixed (71d1d3d5): Attached To names in the files table are separate chips that fit, with a count for the rest.
- `phone-37` fixed (155051c8): A set's phone card no longer repeats the software name; it shows it once, then the track.

## Wave 2, on `master`

- `firstrun-1` already-fixed (e6afc267): Upload audio in the Get started list already opens the file picker and makes tracks from the files; wave 1 changed it.
- `firstrun-2` fixed (7cbdf6fd): Connect dit opens a setup page: what dit is, the download, this instance's address to copy, how to sign in, and the code box as a fallback.
- `firstrun-17` fixed (7cbdf6fd): The setup page leads with the installer for the visitor's platform and offers the others; Settings, the dialog and the README no longer call dit a Mac app. The download links do not work until the first release is tagged.
- `firstrun-30` fixed (526b77a2): Database connections and migrations run in UTC whatever the server's zone; dates already stored wrong stay wrong, and the docs say so.
- `daw-5` fixed (fa253823): Open in DAW and Restore open a dialog that says what dit is and links to its setup, and the samples, plugins and repositories empty states link there too.
- `firstrun-11` fixed (e61b3d11): The Get started list stays until each step is done or it is hidden, ticks off finished steps, and Members has a permanent Invite link.
- `firstrun-13` fixed (2ed930e5): The share dialog and the invite form say when the address only works on this computer or network, and the docs explain who can open a link.
- `firstrun-18` fixed (7cbdf6fd): The README links to the real docs address, and a test holds it to the address in the code.
- `firstrun-19` fixed (f5c0cf89): The first screen says a project is one artist or band, and the name field's example is an artist.
- `daw-20` fixed (7cbdf6fd): The approval page speaks of the code shown in dit, and after approving says what to do next and links back to the project.
- `firstrun-32` fixed (f5c0cf89): Getting started describes the current first screen and the three Get started steps.
- `firstrun-34` fixed (e61b3d11): The week strip waits for the project's first save, and a collection with nothing to play offers Upload audio instead of Play.

## Wave 2, branch `ux-fixes-a`

- `nav-4` fixed (e19d7f73): A Feedback page and a home section list every open comment thread in the project, grouped by what it is about, with version and time and a link to the exact moment; the tracks table has an open-comments column and filter.
- `people-1` fixed (e1e777aa): A comment posted through a share link is written to the activity feed as from a guest, and reads 'Guest <name>' there; guest comments posted before the migration are not added to the feed.
- `people-2` fixed (e19d7f73): Each member has unread comments, counted in the sidebar, dock, project list, home sentence and on tracks, collections and sets, and cleared by having been on screen; existing comments start as read, and there is no email or push.
- `listen-4` fixed (df0587fe): Half-written comments, replies and edits are kept outside the composer, so a waveform click, another version, a closed panel or another page keeps them; reloading the page clears them.
- `listen-5` fixed (df0587fe): The time is caught once, when the composer opens, and only the time chip changes it after that.
- `listen-10` fixed (df0587fe): All lists the song's comments and every version's, each tagged with where it is; the version picker shows open counts and the comments panel lists the other versions with open comments.
- `people-16` fixed (df0587fe): A guest's comment wears a Guest tag outside the name and says which share link it came through; earlier comments by anonymous guest accounts are tagged too, without the link name.
- `people-32` fixed (df0587fe): Typing @ offers the project's members, the server records who a comment names, and a mention is called out in the unread count, the home sentence and the feedback list.
- `listen-13` fixed (df0587fe): The box on All posts to the version shown, with its time, and a visible switch sends it to the song instead.
- `listen-14` fixed (df0587fe): Before the version has been played the box offers 'Add a time', which takes a typed time such as 1:16.
- `listen-15` fixed (df0587fe): Right-click, long press or the menu key on the waveform offers 'Comment at 2:30' and 'Copy link to 2:30'.
- `listen-33` fixed (df0587fe): A link with a time cues the player there without playing, and the comment it names is brought into view and marked.
- `listen-34` fixed (df0587fe): There is a copy link action on each comment, on the version's menu and on any point of the waveform.
- `phone-14` fixed (df0587fe): Opening the comments puts the focus on their heading, with the box below the list on phones; only an explicit comment action focuses the box.
- `phone-15` fixed (df0587fe): The composer is one line until somebody writes, and one chip holds the time: tap to update it, x to remove it.

## Wave 2, branch `ux-fixes-c`

- `listen-2` fixed (ac303ec8): Up next no longer opens with Clear focused, and clearing the queue offers Undo.
- `listen-23` fixed (8a28b209): Labels, waveform, comments and loudness follow the version that is sounding in a comparison, and both versions are named.
- `listen-26` fixed (ac303ec8): The queue comes back after a reload, paused, for the same person only, without anything they can no longer open.
- `listen-28` fixed (9d4e8ced): Play on a row carries on down the list as shown, with its sort and filters.
- `phone-1` fixed (96061c5e): The now-playing sheet fits a phone upright and on its side.
- `listen-3` fixed (ac303ec8): Clear removes only the upcoming tracks and leaves what is playing alone; it is disabled when there are none.
- `listen-25` fixed (491bfec1): Changing the primary version offers Undo, and picking from Compare only picks.
- `listen-27` fixed (599276bd): A strip on the player says what the Lab is changing, with one button to turn it all off.
- `listen-29` fixed (ac303ec8): Play over a queue built by hand shows a toast with Undo; replacing an earlier list play does not.
- `listen-30` fixed (ac303ec8): Adding to the queue shows a toast that leads to Up next; starting when idle stays a setting.
- `listen-31` fixed (ac303ec8): The player says Playing from only when the queue came from there, and otherwise offers to play the rest of the collection.
- `listen-35` fixed (230a6284): Analysis opens showing the loudness strip.
- `listen-37` fixed (f7336dbd): A Lab bounce says what it contains and can be added as a version or an attachment.
- `listen-24` fixed (8a28b209): The key that switches sides is shown beside the compare switch.
- `listen-32` fixed (bfb7166c): Pressing the artwork opens the player on the artwork.
- `phone-32` fixed (3a65057a): Where a touchscreen has no live meter, the row shows the measured loudness instead of still readouts.
- `organise-39` fixed (324f31ea): Pages, tables, cards, menus and the sidebar offer play only where there is audio; command palette rows still offer it and answer with a message.

## Wave 2, branch `ux-fixes-e`

- `live-1` fixed (d0f2277f): Pinned table cells are only solid while the table is scrolled sideways.
- `live-2` fixed (ea210227): The Last activity column is wide enough for its longest wording.
- `live-3` fixed (69fc30ae): The version menu is as wide as its contents.
- `live-4` fixed (4762a304): Move arrows that can do nothing stay hidden with the row's other actions.
- `live-5` fixed (fe217a1c): The phone header drops Import audio, which stays in the + sheet.
- `live-6` fixed (2f93eb18): Track cards say BPM after the tempo.
- `realbrowse-2` fixed (ec12c090): A Continue block lists the five tracks or sets worked on last, its saved times and the masthead's last save open the exact set, and Activity sits open beside it.
- `nav-8` fixed (ec12c090): A Tracks section, on by default and listed in the Pages setting, shows ten tracks with status, latest version and play, uncollected ones first.
- `realwork-26` fixed (a8c2fc46): Activity reads as sentences with names in place of ids, and leaves out any field that has no wording.
- `nav-5` fixed (ec12c090): New counts from each member's last visit to that project, falling back to seven days on a first visit; a refresh or second tab does not clear it.
- `nav-6` fixed (ec12c090): New is limited by track rather than version and has a Show all N button.
- `nav-7` fixed (ec12c090): A new version names who added it when that was not the reader.
- `realwork-28` fixed (a8c2fc46): Activity includes a line per track and day for saves and new versions, and loads older entries.
- `realbrowse-30` fixed (a8c2fc46): A tracklist edit says what was added, removed or reordered, with the titles behind a disclosure.
- `realbrowse-31` fixed (a8c2fc46): The option reads Latest activity with no count, filters ask the server, and Show older pages back through everything.
- `realbrowse-43` fixed (b26dd0ff): Uploads now keep the file's own date and Gone quiet uses it for new imports; tracks imported before this change have no stored date and are unchanged.
- `phone-19` fixed (ec12c090): On phones New follows a shorter masthead, the details rail moves below the page without its repeated counts, and new comments open on their moment.
- `nav-39` fixed (ec12c090): The week strip opens the past year, and Customise this page at the foot opens the section list.
- `realbrowse-42` fixed (a9ec3413): The home's collections table shows cover, title, status, tracks and last save, with initials where there is no cover.

## Wave 2, branch `ux-fixes-f`

- `people-3` fixed (0934e26a): The team's comments, their count, names and waveform marks are left out of every share link by the server, old links included; a switch in the dialog shows them and says how many there are.
- `people-4` fixed (141d49b1): Inviting the same address again keeps the link, renews the role and expiry, and the message says it is the same link as before.
- `people-14` fixed (a7eefaec): Each track on a share page has its own download, and a collection has one for all of them as a zip.
- `firstrun-14` fixed (a7eefaec): The share page, its tab title and its link preview name the artists, or the project when none are credited.
- `people-9` fixed (de621775): Viewers no longer see New on the track, collection and session lists, and the /new pages tell them they are viewers and whom to ask.
- `people-10` fixed (a7eefaec): Project settings have a Share links page listing every link, and a track names the collections it is also shared through.
- `people-11` fixed (a7eefaec): A link is listed by its private label, title or note, with what guests see, when it was made and by whom.
- `people-12` fixed (a7eefaec): The type is called Current version or Snapshot everywhere, and the menu says Freeze to these versions or Follow the current version.
- `people-13` fixed (a7eefaec): Share in a version's menu starts a snapshot of that version and names it in the dialog.
- `people-17` fixed (a7eefaec): The share page shows the name a guest comments under, with Change name and Not you.
- `people-18` fixed (0934e26a): A link can ask for a password; every asset it serves is gated on the server, attempts are rate limited, and changing it locks earlier visitors out.
- `people-19` fixed (0934e26a): Each link shows how often it was opened and when last, leaving out the team and preview robots; plays are not counted.
- `people-20` fixed (a7eefaec): The dialog warns that guests will see an empty page when there is no audio, for both types of link.
- `people-21` fixed (a7eefaec): The date field starts at today and refuses a past date beside the field, and the server refuses one too unless it is unchanged.
- `people-22` fixed (a7eefaec): Turn off is now a real pause with Turn back on, and Delete is separate and says the link cannot be restored.
- `people-23` fixed (966c7a9d): A member who opens a used or expired invite goes to the project, and every invite error page has a way onward.
- `people-24` fixed (966c7a9d): The wrong-account button names the invited address, as the checker asked, and the 'Use another email' message now says to sign in instead.
- `people-27` fixed (86379a9d): Member rows have an always visible menu with Make owner and Remove from project, Revoke is a worded button, and Danger zone links to transferring ownership.
- `people-30` fixed (966c7a9d): Someone removed from an open project is told they no longer have access to it, by name, and an account that had joined one before no longer reads 'Start your first project'.
- `people-31` fixed (966c7a9d): Invites for the signed-in address wait on the projects page and in both project switchers with Accept and Decline, and the inviter learns nothing about accounts.
- `people-35` fixed (86379a9d): Editors who may invite see the pending invites they sent, with copy and revoke.
- `people-36` fixed (86379a9d): Expired and declined invites are marked and offer Renew and copy link.
- `firstrun-23` fixed (86379a9d): The role menus and the invite page say what each role can do.
- `firstrun-31` fixed (966c7a9d): The owner reads why they cannot leave, in the project switcher and the member list, instead of being offered Leave.
- `people-39` fixed (86379a9d): Without email the form is headed Invite someone, the button says Create invite link, and a note says so beforehand.
- `people-40` fixed (86379a9d): Admins and the owner see each member's email address under the name; the server sends it to nobody else.
- `people-43` fixed (a7eefaec): Both lengths on the share page use the same rounding.

## Wave 2, branch `ux-fixes-d`

- `daw-22` built, no status written: a trash with undo and restore for tracks, collections and notes.
