# Findings still to fix

Wave 3, in the order to do it: 9, 11, 14, then 15 last. The text is a report, not orders: where it and the code
disagree, trust the code. Line numbers are from before wave 1. Where the evidence came from a private instance only the
title, fix and places are given.

## 9. Settings, account and admin

### Searching settings or Ctrl+K for members, statuses, machines or dit does not find those pages

**major** · effort M · tried live · `firstrun-15`, `people-6`, `nav-25`, `daw-18`

In 'Search settings', 'statuses' and 'machines' return 'No settings match', though Statuses and Machines are panes in the same sidebar. 'members' returns only 'Members can delete their account'. In Ctrl+K, 'invite' lists expiry and permission settings, 'machine' and 'device' list rate limits, 'dit' lists 'Glyph dither', and 'new project' lists share-link settings.

**Fix:** Index the hub's panes (Members, Statuses, Labels, Fields, Devices, Users, Storage) in settings search and the palette with keywords such as invite, collaborator, dit and computer. Add palette commands for 'Invite someone', 'Connect dit' and 'New project', and rank rate-limit settings last.

**Where:** `apps/client/src/components/settings-hub/search.ts:13`, `apps/client/src/components/settings-hub/HubSearch.tsx:1`, `apps/client/src/components/commands/navigation.ts:36`, `apps/client/src/components/settings-hub/HubSearch.tsx:85`, `apps/client/src/components/settings-hub/layout.ts:56`, `apps/client/src/components/settings-hub/layout.ts:296`, `apps/client/src/components/settings-hub/search.ts:104`, `apps/client/src/components/command-palette/settings-results.ts:43`

### Name, photo, email, password and sign-ins are not in Settings, and settings search points elsewhere

**major** · effort M · tried live · `nav-26`, `people-28`

Open Settings to change your password: Personal has no Account entry. Searching "password" gives server lockout rules, "avatar" gives rate limits, "email" gives rate limits and mail sender. The real page is behind your name at the bottom left, under Profile.

**Fix:** Make Profile the first entry of the Personal section ("Account"), and index name, photo, email, password, signed-in devices and delete account in settings search and the palette.

**Where:** `apps/client/src/components/sidebar/AppSidebar.tsx:258`, `apps/client/src/components/settings-hub/layout.ts:135`, `apps/client/src/components/auth/ProfilePage.tsx:832`, `apps/client/src/components/dock/AccountSheet.tsx:64`

### 'Create reset link' is cut off the right edge of the Users table on a 1440px screen

**major** · effort S · tried live · `people-7`

I opened Settings > Instance > Users at 1440x900. Each row shows 'Make admin', 'Disable' and then a sliver of a letter. The reset button lies past the table edge and is reachable only by scrolling the table sideways, with no visible cue.

**Fix:** Put row actions in a menu, as the phone layout already does, or drop or merge columns so the actions fit. Move the 'needs at least one admin' sentence into a tooltip, since it widens the column.

**Checker's correction:** Put the row actions in a menu or drop columns. Ellis's row also clips its explanation at 'The instance needs at least one'.

**Where:** `apps/client/src/components/admin/AdminUsersTable.tsx:290`, `packages/ui/src/components/table.tsx:23`

### The sole admin who forgets their password is told to 'Ask your instance admin'

**major** · effort S · tried live · `people-8`, `firstrun-22`

On an instance with no mail, the sign-in card shows only 'Ask your instance admin for a password reset link.' For the producer who set the instance up, that person is themselves. The server ships a reset-link command for exactly this, but no screen mentions it.

**Fix:** Make the line a small disclosure: 'Forgot it? Ask your instance admin. If that's you, run reset-link on the server', with a link to the docs section.

**Checker's correction:** Add a line such as 'Are you the admin? Run reset-link on the server' with a docs link.

**Where:** `apps/client/src/components/auth/AuthWrapper.tsx:41`, `apps/web/src/content/docs/docs/self-hosting/operations.mdx:32`, `apps/client/src/app/(app)/forgot-password/page.tsx:20`, `packages/ui/src/components/forms/auth-card.tsx:116`, `.env.example:125`

### Personal settings is one page about 23,500 pixels long with over 100 settings and no common ones first

**minor** · effort L · tried live · `nav-27`, `phone-30`

Click the gear: 14 groups stack in one endless scroll. Film grain, glyph dither and reverb defaults get the same weight as theme, time zone and notifications-type choices, and every untouched row carries a "DEFAULT" label.

**Fix:** Show one group per page, open on a short "Common" page (theme, text size, time zone, date format, start page, playback), fold expert groups (Lab, Tables, Command bar, Pages) as Advanced, and mark only changed rows.

**Where:** `apps/client/src/components/settings-hub/HubPage.tsx:150`, `packages/settings/src/groups/instance-rate-limits.ts:287`, `packages/settings/src/groups/layout.ts`, `packages/settings/src/groups/playback.ts`

### An owner sees the same setting two or three times, for themselves, the project and the instance

**minor** · effort S · tried live · `nav-28`

Searching settings for "theme" or "time zone" returns the same row under Personal, Member defaults (Project) and Member defaults (Instance). In the palette the copies look identical, so "New since" appears three times with no clue which is which.

**Fix:** Show the Personal match first and fold the others under "Also as a default for members". Put the section name in the palette's second line.

**Checker's correction:** They are different scopes, not repeats. Group them under one setting, with the personal row first.

**Where:** `apps/client/src/components/settings-hub/member-defaults.ts:1`, `apps/client/src/components/command-palette/settings-results.ts:52`

### Many setting descriptions are written for developers, not musicians

**minor** · effort M · tried live · `nav-29`

Examples: "in the same vocabulary as its URL's `cols`", "spelled like its URL's `sort`", "when its creation names none ... falls to the column default", "An IANA zone", "The locale dates and numbers are written in".

**Fix:** Rewrite in terms of the result, for example "Columns shown when you open the tracks table" and "Status given to a new track unless you choose one". Do a full pass over packages/settings/src/groups.

**Where:** `packages/settings/src/groups/tables.ts:45`, `packages/settings/src/groups/tables.ts:57`, `packages/settings/src/groups/project-defaults.ts:19`, `packages/settings/src/groups/project-sharing.ts:71`, `packages/settings/src/groups/formats.ts:117`

### Time zone and language are free-text boxes that need exact codes

**minor** · effort S · read in code · `nav-31`

To set a time zone you must type an IANA name such as Europe/London. To set the date language you must type a code such as en-GB. There is no list.

**Fix:** Use a searchable picker with city names and the current offset, and a language list that previews a date. Offer "Use this browser's" as the first choice.

**Where:** `packages/settings/src/groups/formats.ts:117`, `packages/settings/src/groups/formats.ts:49`

### Project settings opens on "Defaults", and Danger zone sits in the middle of the menu

**minor** · effort S · tried live · `nav-32`, `organise-41`

Clicking Project shows Defaults, Sharing, Conventions and Audio, although Statuses is the first menu item. Danger zone is 9th of 14, above Defaults and Sharing. Some items scroll the page and others open a new one.

**Fix:** Open on a General page (name, cover, description, members summary) or on Statuses, move Danger zone last, and make every item behave the same way.

**Where:** `apps/client/src/components/settings-hub/panes/DangerPane.tsx:24`, `packages/settings/src/groups/project-defaults.ts:10`, `apps/client/src/components/settings-hub/panes/DangerPane.tsx`

### Once a machine is connected, nothing offers to connect another or download dit again

**minor** · effort S · tried live · `nav-33`, `daw-19`

Settings > Devices lists the machine and a Remove button. There is no "Connect another machine" or download link. "Connect dit" appears only on an empty project list or an empty project.

**Fix:** Always show "Connect another machine" and "Download dit" on the Devices page, and add both to the palette.

**Where:** `apps/client/src/components/settings-hub/devices/MachinesSection.tsx:109`, `apps/client/src/components/project-home/ProjectQuickstart.tsx:10`, `apps/client/src/app/(app)/projects/page.tsx:93`, `apps/client/src/components/settings-hub/devices/MachinesSection.tsx:110`, `apps/client/src/components/settings-hub/layout.ts:142`

### You cannot see or disconnect AI agents you have allowed into your account

**minor** · effort M · read in code · `nav-36`

The app has a consent screen for connecting an AI agent, and an admin can set how long an agent stays connected. No page lists the agents connected to you or lets you disconnect one.

**Fix:** Add a "Connected apps" list with last use and Disconnect beside signed-in devices.

**Checker's correction:** Needs a new server endpoint that removes the consent and its refresh tokens. Applies only when MCP is enabled.

**Where:** `apps/client/src/components/auth/ConsentForm.tsx:1`, `apps/client/src/components/auth/ProfilePage.tsx:832`, `packages/settings/src/groups/instance-integrations.ts:47`

### Sign-in on the invite page offers no help with a forgotten password

**minor** · effort S · read in code · `people-25`

On the invite page's Sign in tab I entered a wrong password and got 'Invalid email or password' and nothing else. The normal sign-in card shows a recovery line; this one does not, and neither does sign-in on the share page.

**Fix:** Pass the same recovery option to the invite and share sign-in forms, and return to the invite after a reset.

**Where:** `apps/client/src/components/auth/InviteFlow.tsx:96`, `apps/client/src/components/share/ShareSignIn.tsx:62`, `apps/client/src/components/auth/AuthWrapper.tsx:45`

### The Users table says 'Never' for anyone who has signed out

**minor** · effort S · read in code · `people-33`

Eddie had registered, commented and then signed out. The admin's Users page showed Last seen 'Never'; the phone layout words it 'Never signed in'.

**Fix:** Store a last-seen time on the account rather than reading it from live sessions, or show 'Signed out' or 'Unknown'.

**Where:** `apps/server/src/db/queries/instance-users.ts:68`, `apps/client/src/components/admin/AdminUsersTable.tsx:285`

### 'Make admin' takes effect on one click, with no confirmation, message or undo

**minor** · effort S · tried live · `people-34`

Clicking 'Make admin' next to a user immediately gave them control of the whole instance. The only change was a word in the Role column. Removing admin and disabling a user both show an undo toast.

**Fix:** Confirm with one sentence on what an admin can do, then show 'Eddie is now an admin' with Undo.

**Where:** `apps/client/src/components/admin/AdminUsersTable.tsx:119`, `apps/client/src/components/admin/AdminUsersTable.tsx:300`

### The delete-account text contradicts itself about what happens to your comments

**minor** · effort S · read in code · `people-37`

It reads: 'Deletes your comments, activity and notes. Your comments and activity on projects you share stay, attributed to "Deleted user".'

**Fix:** Say 'Deletes your account and your notes. Comments and activity in shared projects stay, shown as "Deleted user".' Mention projects only you are in when there are some.

**Where:** `apps/client/src/components/auth/ProfilePage.tsx:726`

### Region defaults ignore the browser: everyone starts on en-GB, 24-hour and weeks from Sunday

**minor** · effort M · read in code · `firstrun-29`

Under Settings > Personal > Formats the defaults are fixed: locale en-GB, 24-hour clock, week starting Sunday. Only the time zone follows the browser. Language and region is a free text box where you must type a code such as 'de-DE'.

**Fix:** Default locale, clock and week start to 'Match this browser', as time zone does, and make the region a searchable list.

**Checker's correction:** Give locale, clock and week start the same 'auto' default the time zone already has.

**Where:** `packages/settings/src/groups/formats.ts:48`, `packages/settings/src/groups/formats.ts:49`, `packages/settings/src/groups/formats.ts:60`, `packages/settings/src/groups/formats.ts:90`

### Project files are below the whole repository list on the Assets settings page

**minor** · effort S · read in code · `realbrowse-32`

**Fix:** Put the files table, upload and Find duplicates first. Replace the repository list with one line, 'N repositories, N MB', linking to the Repositories page, which already shows the same list.

**Where:** `apps/client/src/components/settings-hub/panes/AssetsPane.tsx:44`, `apps/client/src/components/settings/ProjectRepos.tsx:29`

### The Devices page opens with a long list of rejected files before your computer

**minor** · effort S · read in code · `realbrowse-35`

**Fix:** Show machines first. Fold the rejected files under a head with a count, such as 'Files you told dit to ignore (N)', with one line of explanation. Change the button to 'Stop ignoring'.

**Where:** `apps/client/src/components/settings-hub/devices/MachinesSection.tsx:56`, `apps/client/src/components/settings-hub/devices/RejectionList.tsx:58`, `apps/client/src/components/settings-hub/devices/RejectionList.tsx:77`, `apps/client/src/components/settings-hub/devices/MachineRow.tsx:99`

### Storage figures do not say what uses the space

**minor** · effort M · read in code · `realbrowse-41`

**Fix:** Split the total into audio versions, attachments, images and repositories. Link the project row to its Assets page sorted by size.

**Checker's correction:** Rows do link: storageScopeHref sends projects to their home and users to the Users page, with only a hover style to show it. Point projects at their Assets pane instead, make the link visible, and split the total into audio, images, attachments and repositories.

**Where:** `apps/client/src/components/settings/SettingsStorage.tsx:40`, `apps/client/src/components/admin/AdminStorageSection.tsx:71`

### Several settings group names mislead: Feedback, Conventions, Navigation, Layout, Pages

**polish** · effort S · read in code · `nav-30`

"Feedback" holds vibration, toast position and delete confirmations, not listening feedback. "Conventions" holds two numbers about the home page. The start page is under "Navigation", the sidebar under "Layout" and the home page under "Pages".

**Fix:** Rename Feedback to "Notices and confirmations" and Conventions to "Home page timing". Merge Navigation, Layout and Pages into one "Sidebar and pages" group.

**Checker's correction:** Layout ('The sidebar and the phone's tab bar') is described accurately, so it is weak evidence. Rename Feedback to 'Notices and confirmations', Navigation to 'Start page', and move 'Quiet after' and 'New since' under Project home.

**Where:** `packages/settings/src/groups/feedback.ts:62`, `packages/settings/src/groups/project-conventions.ts:6`, `packages/settings/src/groups/navigation.ts:17`, `packages/settings/src/groups/layout.ts:26`

### Devices page promises browser-only settings it does not have, and signed-in devices live elsewhere

**polish** · effort S · tried live · `nav-34`

The page says "What stays with one browser, and the machines you use" but shows only dit machines. The list of browsers you are signed in on is on Profile, under "Signed-in devices".

**Fix:** Rename the page "Machines (dit)" with a matching sentence, or move the signed-in devices list here.

**Where:** `apps/client/src/components/settings-hub/layout.ts:142`, `apps/client/src/components/settings-hub/panes/DevicesPane.tsx:17`

### Email is labelled '(unverified)' on instances that have no way to verify it

**polish** · effort S · read in code · `people-41`

The profile page says 'Currently eddie@example.com (unverified).' With mail off there is no verify button and nothing the person can do.

**Fix:** Hide the label when mail is off. When mail is on, add 'Send verification email'.

**Where:** `apps/client/src/components/auth/ProfilePage.tsx:414`

### A used password-reset link still shows the full reset form

**polish** · effort S · read in code · `people-42`

After resetting with a link, opening the same link again shows 'Choose a new password' with a working-looking field. The page does not check the link before the person types a new password.

**Fix:** Check the token when the page loads and show 'This link has been used. Sign in, or ask for a new one.'

**Where:** `apps/client/src/components/auth/ResetPasswordForm.tsx:1`

### Sign-in has no 'show password' button

**polish** · effort S · tried live · `phone-36`

Type a password on the phone sign-in form. There is no way to see what was typed.

**Fix:** Add a show/hide toggle to the password field on sign-in, register and reset.

**Where:** `apps/client/src/app/(app)/sign-in/page.tsx`, `apps/client/src/components/auth/AuthWrapper.tsx:38`

### On Devices, 'Remove' means three different things and looks the same each time

**polish** · effort S · tried live · `realbrowse-36`

**Fix:** Use 'Stop ignoring' for files and folders and 'Disconnect computer' for the machine.

**Checker's correction:** No data risk: removing a machine asks 'Remove {name}?' first (MachineRow 177-181). Only the labels need work, e.g. 'Remove machine' and 'Dismiss'.

**Where:** `apps/client/src/components/settings-hub/devices/RejectionList.tsx:77`, `apps/client/src/components/settings-hub/devices/MachineRow.tsx`

### Also noticed while checking

- The Users table cuts off its own note about needing at least one admin at 1440px.
- The reset-password page with no token offers "Send a new link", which probably loops back to sign-in when mail is off. Read in code, not tried.

## 11. Ableton sets, repositories, samples and plugins

### The full session page is reachable only through a menu in the drawer

**major** · effort M · tried live · `daw-7`

Opening any set that belongs to a track redirects to a half-width drawer. Adding notes, attachments or comments, seeing the file path, and the fuller history exist only on the full page, reached by the drawer's '...' > 'Open full session page'.

**Fix:** Put a visible 'Open full page' control in the drawer header, and bring notes, attachments and comments into the drawer. Stop redirecting links that explicitly target a session.

**Where:** `apps/client/src/modules/session/page.tsx:149`, `apps/client/src/modules/session/history.tsx:98`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1066`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1337`

### 'Link existing set' silently takes a set away from another track, with no undo

**major** · effort S · read in code · `daw-8`

On a second track choose Studio > Link existing set. The list shows sets already on other tracks looking the same as free ones. Pick one: the toast says 'Assigned "daw-song v1" to track' and the set has left the first track.

**Fix:** Show the current track on each row ('on Halogen'), list free sets first, confirm with 'Move from Halogen?', and add Undo to the toast.

**Where:** `apps/client/src/components/product-linking/pickers.tsx:178`, `apps/client/src/components/product-linking/pickers.tsx:195`

### A track with exactly one DAW set has no visible way to add a second

**major** · effort S · tried live · `daw-9`

With no set, the track offers '+ DAW set'. With two or more, the drawer has a set switcher with add options. With exactly one, neither appears. The only route found is the Collections '+' in the rail, then the Session tab in that dialog.

**Fix:** Always show the set switcher or a '+ Set' button in the drawer, whatever the count.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:934`, `apps/client/src/modules/track/page.tsx:340`, `apps/client/src/modules/track/page.tsx:516`

### Clicking Compare on an older save appears to do nothing

**major** · effort S · tried live · `daw-10`

In the drawer's History tab, scroll down the log, expand the saves and click Compare. The comparison opens above the log, off screen. Only small TO and FROM marks change where you are looking.

**Fix:** Scroll to and focus the Comparing section when a comparison starts, or open it next to the clicked row. Add a 'Back to log' link.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:1452`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1505`

### Almost no samples are stored on the server, and only a 'Samples 0 Bytes' caption hints at it

**major** · effort M · tried live · `realwork-21`, `realbrowse-6`

**Fix:** Say it plainly on the repository list and page, e.g. 'Sets only: N samples are not stored here'. Put the same note by Download and Restore. Offer 'Push samples' for all repositories, with a size estimate.

**Where:** `apps/client/src/components/repo/RepoPushSamples.tsx:15`, `apps/client/src/lib/sample-state.ts:21`, `apps/client/src/modules/project/repo.tsx:92`, `apps/client/src/modules/project/samples.tsx:60`, `apps/client/src/lib/repo-copy.ts:63`, `apps/client/src/components/repo/RepoPushSamples.tsx:44`, `packages/settings/src/groups/instance-limits.ts:163`, `apps/client/src/modules/project/repos.tsx:38`

### The missing-samples warning is followed by advice that does not fix missing samples

**minor** · effort S · read in code · `daw-14`

On Gear & Samples: 'Live can't find 6 samples', then directly below 'Collect All and Save in Live brings these into the project.' The second line is about samples stored outside the project, but it reads as the fix for the six missing ones.

**Fix:** Separate the two messages. For missing: explain locating the files in Live's File Manager and name them. For outside files: '12 samples live outside the project. Collect All and Save copies them in.'

**Where:** `apps/client/src/components/session/SessionSamples.tsx:42`, `apps/client/src/components/session/SessionSamples.tsx:52`

### The Studio sidebar group starts closed, hiding sets, samples and the missing-sample warning

**minor** · effort S · read in code · `daw-16`

DAW Sets, Plugins, Samples and Repositories sit under 'Studio', the one sidebar group collapsed by default. The unassigned count and the amber missing-samples dot are inside it.

**Fix:** Open the group by default once a project has a set, and show the count and warning dot on the closed group's heading.

**Where:** `packages/settings/src/groups/layout.ts:87`, `apps/client/src/components/sidebar/AppSidebarGroup.tsx:167`

### Unlinking a DAW set from its track is instant, with no confirm or undo

**minor** · effort S · read in code · `daw-24`

In the drawer menu, 'Unlink from this track' acts at once and shows 'Unlinked from track'. The same kind of action in the project's unassigned list offers Undo.

**Fix:** Add the same Undo to this toast, restoring the track and the main flag.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:695`, `apps/client/src/components/track/TrackStudioDrawer.tsx:705`

### The full session page has no delete, unlink or move to another track

**minor** · effort S · read in code · `daw-25`

Open a set's full page. You can edit its title and details, but there is no menu for deleting it, unlinking it or moving it to a different track. An assign prompt appears only while it is unassigned.

**Fix:** Add the drawer's actions menu to the full page, plus 'Move to another track'.

**Where:** `apps/client/src/modules/session/page.tsx:382`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1082`

### A set added by hand is almost empty and shows 'manual' as its DAW

**minor** · effort M · read in code · `daw-27`

Without dit, add a set by hand. The drawer shows 'DAW manual', 'Sessions added by hand have no structure to show.', empty History and Gear tabs, and a disabled 'Open in DAW'. Adding a file or path is possible only on the hidden full page. The first one is not made the main set.

**Fix:** For manual sets, hide the empty tabs and disabled button, show notes and file upload directly, label it 'Added by hand', and make the first set on a track the main one.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:1337`, `apps/client/src/modules/session/page.tsx:382`

### 'View all' under unassigned DAW sets opens every set instead

**minor** · effort S · read in code · `daw-35`

On the project home, 'View all' beneath Unassigned DAW sets goes to the full list with no filter, though an unassigned filter exists.

**Fix:** Link to the list with unassigned=true.

**Where:** `apps/client/src/components/project-home/UnassignedSetsList.tsx:369`

### 'Push samples' on a repository has no explanation of what it does or costs

**minor** · effort S · read in code · `daw-36`

The repository page has a bare 'Push samples' switch. It does not say that samples stay off the server while it is off, or that turning it on uploads audio and uses storage.

**Fix:** Add a line: 'Upload the samples in this project so collaborators get them. Uses storage.' Link here wherever a sample says 'not pushed'.

**Where:** `apps/client/src/components/repo/RepoPushSamples.tsx:44`, `apps/client/src/modules/project/repo.tsx:79`

### Sample totals disagree between a set and the Samples page

**minor** · effort S · read in code · `daw-37`

The Samples page says '38 samples across 1 set'. That one set's Gear tab lists 48. The other 10 are Library samples, hidden by a 'Library' button that shows no count.

**Fix:** Say '38 samples · 10 from Ableton's Library hidden' with a Show link.

**Where:** `apps/client/src/modules/project/samples.tsx:42`, `apps/client/src/modules/project/samples.tsx:93`

### Missing samples are scattered through the whole list instead of shown first

**minor** · effort S · read in code · `daw-38`

A set's Gear tab lists 48 samples with the 6 missing ones mixed in, and no way to filter. On the full session page, history sits beneath all 48 rows.

**Fix:** Group missing samples at the top, collapse the rest after about ten, and add 'Copy list of missing files'.

**Where:** `apps/client/src/components/session/SessionSamples.tsx:36`

### Audio analysis jobs link to project settings instead of the track

**minor** · effort S · read in code · `daw-40`

Click a running or failed audio analysis in the jobs list. It opens Settings > Assets for the project rather than the song.

**Fix:** Store the track id when the job is queued and link to the track.

**Where:** `apps/client/src/components/jobs/job-row.ts:128`, `apps/client/src/components/jobs/job-row.ts:150`, `apps/server/src/db/queries/track-audio-queue.ts:44`

### Repositories do not show which track or collection they belong to

**minor** · effort M · tried live · `realbrowse-34`, `realwork-23`

**Fix:** Show the linked track (or 'No track linked') and set count on each row, include the track title in the search, and add an 'Unlinked' filter. Trim the trailing ' Project'.

**Where:** `apps/client/src/components/settings/ProjectReposList.tsx:15`, `apps/client/src/components/settings/ProjectReposList.tsx:42`, `apps/client/src/lib/repo-copy.ts:94`, `apps/client/src/modules/project/repo.tsx:120`

### Samples lists Ableton's built-in files first even with Library switched off

**minor** · effort M · read in code · `realbrowse-37`, `realwork-30`

**Fix:** Treat files under the DAW's application folder (App-Resources/Builtin) as library samples when dit reports them, and reclassify the existing rows.

**Checker's correction:** Fix the kind mapping in dit's sample_refs and the scanner's matching map, not the client. Existing saves need a re-read.

**Where:** `apps/client/src/lib/samples-graph.ts:102`, `packages/settings/src/groups/pages.ts:206`, `packages/api/src/enums.ts:119`, `apps/client/src/lib/samples-graph.ts:52`, `apps/client/src/components/project/SamplesLibraryToggle.tsx:14`, `apps/server/src/db/queries/session-samples.ts:137`

### A large graph pushes the actual list off screen on Plugins and Samples

**minor** · effort M · tried live · `realbrowse-39`, `realwork-32`

**Fix:** Put the list first and the graph behind a 'Map' tab, or fold the graph with a remembered state. Collapse it automatically while a search is typed.

**Checker's correction:** InventoryWeb already folds it closed when a project has two or fewer sets, for exactly this reason, and with few sets the Samples list is first. Projects with more sets still get it fully open. Extend the fold to all sizes and remember the choice. realwork-32 repeats this.

**Where:** `apps/client/src/components/inventory/InventoryPage.tsx:54`, `apps/client/src/components/inventory/InventoryPage.tsx:60`, `apps/client/src/components/inventory/InventoryWeb.tsx`

### Imported sets' history shows one import entry with the import date and folds away the real saves

**minor** · effort S · read in code · `realwork-15`

**Fix:** For an import commit, expand its saves by default and title the row with their range, e.g. 'N saves, first date – last date'. Show the import date as secondary text.

**Where:** `packages/ui/src/components/session-structure/commit-log.tsx:195`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1525`

### The DAW set picker lists similar names with no dates, so you cannot tell which is newest

**minor** · effort S · read in code · `realwork-16`

**Fix:** Add 'saved <when> · N saves' to each option, and sort by last save after the main set.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:948`, `apps/client/src/components/track/TrackStudioDrawer.tsx:957`

### The Studio drawer's Overview leads with 'Nothing recorded changed between these saves'

**minor** · effort S · read in code · `realwork-17`

**Fix:** Lead Overview with last saved, machine, BPM, key, track and scene counts. Show the change block only when something changed, headed 'Since the previous save'.

**Where:** `packages/ui/src/components/session-structure/save-diff-card.tsx:158`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1525`

### History contradicts its own commit titles with 'Nothing the diff tracks changed'

**minor** · effort S · read in code · `realwork-18`

**Fix:** Hide the line when the commit message already describes changes. Otherwise say 'No track, device or clip count changes'.

**Where:** `packages/ui/src/components/session-structure/commit-log.tsx:209`

### The Gear tab shows a raw number and a lowercase format where the plugin maker should be

**minor** · effort S · read in code · `realwork-20`

**Fix:** Hide a manufacturer value that is all digits and uppercase the format, using the same formatter as the Plugins page. Better still, take the maker name from another set that has it.

**Where:** `apps/client/src/components/track/track-studio-devices.ts:49`, `apps/client/src/lib/plugins-graph.ts:55`

### The repository page always shows a 'Sessions not in dit' link that looks like a status and leads nowhere

**minor** · effort S · read in code · `realwork-22`

**Fix:** Remove it from the repository page. If it is kept on the list page, show it only when the count is above zero: 'N DAW sets are not in dit'.

**Where:** `apps/client/src/modules/project/repo.tsx:74`

### The Samples page can fail with a bare 'This page couldn't load' screen that has no navigation

**minor** · effort M · read in code · `realwork-29`

**Fix:** Find the server error behind it. Page or virtualise the sample list instead of sending every row, and cache the computed web. Add an app-level error page that keeps the navigation and a link home.

**Checker's correction:** One failure in about five loads with no cause found. (app)/error.tsx and the project error.tsx exist, so a bare screen means an error above them or a failed script load; the same screen appears offline (phone-3). Add a global error page, page the sample list, and check the server log before calling it a Samples bug.

**Where:** `apps/client/src/components/inventory/SampleRows.tsx:72`, `apps/server/src/db/queries/session-samples.ts:126`, `apps/client/src/app/layout.tsx`

### The Plugins page counts channels inside sets as 'tracks'

**minor** · effort S · read in code · `realwork-31`

**Fix:** Call them 'channels' or 'set tracks' on Plugins, in the sessions table and in the drawer.

**Where:** `apps/client/src/components/inventory/PluginRows.tsx:153`, `apps/client/src/entities/session/columns.tsx:186`

### 'Edit set details' only lets you rename the set

**polish** · effort S · read in code · `daw-26`

Choose 'Edit set details' in the drawer menu. The dialog is titled 'Rename DAW set' and has one name field.

**Fix:** Call it 'Rename', or make the dialog edit notes and DAW as well.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:1080`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1667`

### The drawer shows '12.2.1' as the DAW, without the word Ableton

**polish** · effort S · tried live · `daw-28`

In the drawer's Overview the DAW field reads '12.2.1', and the rail reads 'halogen long outro · 12.2.1'.

**Fix:** Show 'Ableton Live 12.2.1' everywhere.

**Where:** `apps/client/src/components/track/TrackStudioDrawer.tsx:1176`, `apps/client/src/components/product-linking/pickers.tsx:188`

### 'Open song on the web' from dit lands on the track, not on the set you had open

**polish** · effort S · read in code · `daw-41`

From an open set in dit, 'Open song on the web' goes to the track page. To see that set's history you then open Studio and choose the set.

**Fix:** Add the set to the link (studio=overview and session=N), or offer both 'Open song' and 'Open set history'.

**Where:** `apps/desktop/src-tauri/src/reducer/mod.rs:682`, `apps/desktop/src/set/set-masthead.tsx:148`

### The plugins 'Set constellation' is an unlabelled drawing with no explanation

**polish** · effort S · read in code · `daw-42`

Open 'Set constellation' on the Plugins page. Six dots joined by lines appear, some solid and some dashed, with no visible labels, legend or description.

**Fix:** Add one line ('Sets joined to the devices they use'), a legend for the line styles, and labels when there are few dots. Hide it for a single set.

**Where:** `apps/client/src/modules/project/plugins.tsx:65`

### The 'Library' button on Samples does not say what it does or whether it is on

**polish** · effort S · tried live · `realbrowse-38`

**Fix:** Label it 'Show library samples' with a check mark, and mention the hidden number in the lede.

**Where:** `apps/client/src/components/inventory/InventoryFilters.tsx:117`, `apps/client/src/modules/project/samples.tsx:93`

### Every history row repeats four text buttons, including 'Copy dit command', which crowds out the log

**polish** · effort S · tried live · `realwork-19`

**Fix:** Keep Compare visible and move the rest into a three-dot menu, as the touch layout already does.

**Where:** `apps/client/src/components/session/CommitRowActions.tsx:153`

## 14. Phone and offline

### Opening the app offline shows a bare 'This page couldn't load' instead of the offline page

**major** · effort S · tried live · `phone-3`

With the service worker installed, go offline and load the app fresh. The offline document is served, then its JavaScript fails to load and the framework's unbranded 'This page couldn't load / Reload / Back' screen replaces it. It stays there after the connection returns.

**Fix:** Precache the offline page's script chunks along with its CSS and fonts, or make /offline a static page that needs no client JavaScript. Reload automatically on the 'online' event.

**Where:** `apps/client/src/lib/sw-classify.ts:86`, `apps/client/public/sw.js:232`, `apps/client/src/app/offline/page.tsx`

### Board view on a phone fills the first screen with filter buttons and shows no cards

**major** · effort M · tried live · `phone-5`

Open Tracks and switch to Board. Seven filter/view buttons wrap over four rows, followed by 'Show 5 empty columns' and the status tabs. No card is visible without scrolling at 390x664.

**Fix:** Use the list view's single Filter button and sheet on the phone board, and move 'Show empty columns' into it.

**Where:** `apps/client/src/components/tables/board/BoardView.tsx:793`, `apps/client/src/components/tables/cards/FilterSheet.tsx:209`

### Sort, saved views and multi-select are hidden behind a button called 'Filter'

**minor** · effort S · read in code · `phone-16`

On phone lists the only toolbar button is 'Filter'. Inside, after the filters, are Views, a 16-entry Sort list in table order (ID first, ISRC and ISWC included, Last Updated 15th) and finally 'Select rows'. On lists without filters the same button is called 'Options'.

**Fix:** Label it 'Filter & sort' everywhere, put Sort first with Last updated, Title and Status on top, and add 'Select' to a card's action sheet.

**Where:** `apps/client/src/components/tables/parts/Toolbar.tsx:180`, `apps/client/src/components/tables/cards/FilterSheet.tsx:235`

### Delete sits in the middle of a card's action sheet, with Rename and Labels below it

**minor** · effort S · tried live · `phone-17`

Tap ⋮ on a track card and scroll. Delete appears before Rename, Labels and Artists, which are below the fold.

**Fix:** Render Rename, Labels and Artists before the shared action list, or split the destructive group out and render it last.

**Where:** `apps/client/src/components/tables/cards/RowActionSheet.tsx:207`, `apps/client/src/components/tables/RowActions.tsx:378`

### Lifting your finger after a long press can trigger the menu row that appears under it

**minor** · effort S · tried live · `phone-18`

Press and hold a track card until its action sheet opens, then let go without moving. In testing, the row now under the finger was activated: 'Set status' or 'Set priority' opened, or 'Open page' navigated away.

**Fix:** Ignore clicks in the sheet until a new pointerdown has happened inside it, instead of swallowing the click only on the pressed card.

**Where:** `apps/client/src/hooks/use-long-press.ts:25`, `apps/client/src/components/tables/cards/RowActionSheet.tsx:226`

### On a collection page the tracks start about one and a half screens down

**minor** · effort M · tried live · `phone-20`

Open an album. Details, progress and notes come first; the tracklist needs a long scroll. Each card repeats the artist and the album's own name but shows no duration, version or comment count. All tracks shows about three tracks per screen.

**Fix:** On phones, put the tracklist directly after the masthead and collapse details. Inside a collection, replace the collection name with duration, current version and comment count.

**Where:** `apps/client/src/modules/collection/page.tsx:293`, `apps/client/src/modules/collection/page.tsx:341`, `apps/client/src/components/tables/cards/card-fields.ts:4`

### Project switcher has no 'All projects' link and barely marks the current project

**minor** · effort S · read in code · `phone-22`

Tap the project name. The sheet lists projects and 'New project' only. The current one is marked by slightly darker text. The Projects page is reachable by holding Home, through a Search command, or an installed-app shortcut.

**Fix:** Add 'All projects' at the bottom of the sheet and a tick beside the current project.

**Where:** `apps/client/src/components/dock/ProjectSwitcherSheet.tsx:50`, `apps/client/src/components/dock/tabs.ts:80`

### Offline, tapping a tab replaces the page you were reading with an endless skeleton

**minor** · effort M · tried live · `phone-24`

Lose connection while reading a page and tap another tab. The page is replaced by a loading skeleton that did not resolve in the 6 seconds I waited.

**Fix:** When offline, keep the current page and show 'You're offline, this page isn't available', or time out to the offline message with Retry.

**Checker's correction:** Offline, tapping a tab gives no usable result: in my runs nothing happened, in the reviewer's a skeleton stayed. Either way there is no message about that page. Show 'You're offline' when a navigation fails.

**Where:** `apps/client/public/sw.js`, `apps/client/src/components/dock/TabBar.tsx`

### Turning the phone sideways switches to the cramped desktop layout

**minor** · effort M · read in code · `phone-29`

Rotate to landscape (844x390). The dock is replaced by the desktop sidebar, which takes about 30% of the width and shows a keyboard shortcut hint. The track list shows one row.

**Fix:** Choose the phone layout by height or coarse pointer as well as width, for example keeping it below about 500px tall.

**Where:** `packages/ui/src/hooks/use-mobile.ts`

### Dots on the phone tab bar look like unread badges but only hint at a long-press shortcut

**minor** · effort S · tried live · `people-29`, `phone-4`

On a phone, Home, Collections, Tracks and Notes each have a dot at the top right of the icon. They never clear. In the code they mark that the tab has a long-press action.

**Fix:** Remove the dots and teach long-press another way. Keep that position free for real unread markers.

**Where:** `apps/client/src/components/dock/TabBar.tsx:163`, `apps/client/src/components/dock/TabBar.tsx:166`, `apps/client/src/components/dock/TabBar.tsx:236`, `apps/client/src/components/dock/tabs.ts:80`

### The chevron on collection cards expands in place when it looks like 'open'

**polish** · effort S · read in code · `phone-25`

Tap the '>' on a collection card. Instead of opening the collection it unfolds a list of tracks showing title and priority only, with no play button or status.

**Fix:** Use a downward chevron with a '4 tracks' label, and give the child rows a play button and status.

**Checker's correction:** The chevron is an expander by design, as in the desktop table. The complaint is only about how it looks; I did not check the icon's direction live.

**Where:** `apps/client/src/components/tables/cards/RowCard.tsx:125`

### Nothing in the app mentions that it can be installed to the home screen

**polish** · effort S · read in code · `phone-28`

Use the app in a phone browser: no hint, setting or search result explains installing. Searching 'install' returns tracks and assets.

**Fix:** Add an 'Install on this phone' row to the account sheet or settings with per-platform steps, and a search entry for 'install'. An automatic prompt is not needed.

**Checker's correction:** The guide says 'Projammr does not prompt you to install it; the browser's own menu is the way in', so having no prompt is deliberate. A quiet help row would still help, since share-sheet upload depends on installing.

**Where:** `apps/client/src/app/manifest.ts`, `apps/web/src/content/docs/docs/guide/phones.mdx:80`

### The phone guide describes tabs and gestures the app no longer has

**polish** · effort S · tried live · `phone-31`

The guide lists the tabs as Collections, Tracks, Notes, Sessions and Search. The app has Home, Collections, Tracks, Notes and Search. It says tapping a cover opens a peek; it plays the track. It says only Notes has press-and-hold, and does not mention the + button.

**Fix:** Update the tab list, cover behaviour, press-and-hold list and + button.

**Where:** `apps/web/src/content/docs/docs/guide/phones.mdx:22`, `apps/web/src/content/docs/docs/guide/phones.mdx:40`

### Some text buttons are very small touch targets, such as 'Edit' on Description

**polish** · effort S · read in code · `phone-34`

The 'Edit' button above a description or notes block responds only within about 19x16px. 'Reply' on comments is about 28px wide.

**Fix:** Apply the expanded hit area used elsewhere on touch screens.

**Where:** `apps/client/src/components/editing/Description.tsx:517`

### '+ PROJECT' and '+ TRACK' labels look like add buttons but do nothing

**polish** · effort S · tried live · `phone-35`

Beside the cover on project and track pages is a small '+ TRACK' or '+ PROJECT'. It is a decorative label. On project home the project name also appears three times within the first screen.

**Fix:** Drop the plus from these labels, and hide the breadcrumb on project home.

**Checker's correction:** The plus is a decorative house mark, hidden from screen readers, used on many headings. It does clash with real '+ Add' controls on the same pages, so consider a different glyph.

**Where:** `apps/client/src/modules/project/page.tsx`

## 15. One word for each thing

### The same thing is called session, DAW set, DAW session, set and manual session

**minor** · effort M · tried live · `firstrun-20`, `nav-20`, `organise-31`, `daw-15`, `realbrowse-19`, `realwork-33`

The sidebar says 'DAW Sets' and opens a page titled 'All sessions'. Project home says '0 sessions' in the masthead and '0 DAW sets' in the rail. A track offers '+ DAW set', whose panel offers 'Link existing set…' and 'New manual session'. The palette says 'Sessions'.

**Fix:** Pick one word for the entity, use it in the sidebar, chip, rail, drawer, list title and palette, and explain it once in the empty state.

**Where:** `apps/client/src/components/sidebar/AppSidebarGroup.tsx:140`, `apps/client/src/components/track/TrackStudioRailBlock.tsx:122`, `apps/client/src/components/track/TrackStudioDrawer.tsx:1111`, `apps/client/src/modules/project/page.tsx:854`, `apps/client/src/entities/session/index.ts:5`, `apps/client/src/modules/project/page.tsx:915`, `apps/client/src/components/project-home/today-copy.ts:29`, `apps/client/src/components/commands/navigation.ts:36`

### A bounce is called audio version, track audio, version and render in different places

**minor** · effort S · tried live · `firstrun-21`, `listen-8`

The checklist says 'audio version', the track page says 'Add a track audio', the dialog is 'Track audios', one menu says 'Manage track audios…' and another says 'Manage versions…' for the same dialog, and project home says '2 renders since yesterday' for two files I uploaded.

**Fix:** Use 'version' for the entity and 'bounce' for the file. Suggested: 'Add a version', dialog 'Versions', 'Manage versions…' in both menus, '2 new versions since yesterday'.

**Where:** `apps/client/src/components/track-audio/TrackAudioSection.tsx:504`, `apps/client/src/components/track-audio/TrackAudioDialog.tsx:201`, `apps/client/src/components/track-audio/TrackAudioDropdown.tsx:36`, `apps/client/src/components/project-home/TodayReadout.tsx:81`, `apps/client/src/components/track-audio/TrackAudioSection.tsx:128`, `apps/client/src/components/track-audio/TrackAudioDialog.tsx:184`, `apps/client/src/components/track-audio/TrackAudioDialog.tsx:274`, `apps/client/src/components/attachments/AppAttachment.tsx:262`
