import { useMemo, type JSX } from "react";
import { artVarsFromAccent } from "@workspace/ui/lib/art";

import { artUrl, type OpenSet, type Snapshot } from "../ipc";
import { CommitBox } from "../set/commit-box";
import { DeepDiffTracks } from "../set/deep-diff-tracks";
import { IncomingLine } from "../set/incoming-line";
import { NothingToCommit } from "../set/last-commit";
import { SavesList } from "../set/saves-list";
import { RenderBand } from "../renders/render-list";
import { RenameProposals } from "../set/rename-proposal";
import { SetMasthead } from "../set/set-masthead";
import { SkylineReadout } from "../set/skyline-readout";
import { skylineStructure } from "../set/skyline-model";
import { StatusLines } from "../set/status-lines";
import { liveLines } from "../set/status-model";
import { TrackProposalCard } from "../set/track-proposal";
import { UntrackedNotice } from "../set/untracked-set";

/** The width the cover is asked for: the band is 400px, so double that keeps it sharp on a Retina screen. */
const ART_WIDTH = 800;

/**
 * The open set, top to bottom as a commit runs: the masthead lit by the track's cover, the skyline with the tracks
 * changed since the last commit lit, the commit box (or "Nothing to commit" and the last commit), then the saves.
 * The set's accent, the cover's, is set here so every `text-art` below reads it.
 */
export function SetScreen({
  snapshot,
  open,
  flushTop = true,
}: {
  snapshot: Snapshot;
  open: OpenSet;
  flushTop?: boolean;
}): JSX.Element {
  const { artwork, headMeta, latestMeta, liveTracks, tracksChanged } = snapshot;
  const platform = snapshot.host.platform;
  const artworkUrl = useMemo(
    () => (artwork ? artUrl(artwork.assetPath, ART_WIDTH, platform) : null),
    [artwork, platform]
  );
  const artVars = useMemo(
    () =>
      artVarsFromAccent(artwork?.accentHue, artwork?.accentChroma, artworkUrl),
    [artwork, artworkUrl]
  );
  const structure = useMemo(
    () =>
      skylineStructure({
        head: headMeta,
        latest: latestMeta,
        live: liveTracks,
        changed: tracksChanged,
      }),
    [headMeta, latestMeta, liveTracks, tracksChanged]
  );

  const setKey = `${open.path}|${open.branch ?? ""}`;
  const latestSaveId = snapshot.saves[0]?.id ?? "";
  const deepDiffCacheKey = `${setKey}|${latestSaveId}|${snapshot.lastCommit?.at ?? ""}|${snapshot.lastCommit?.message ?? ""}`;
  const hasSectionOrSampleChanges = snapshot.clauses.some(
    (clause) => clause.kind === "section" || clause.kind === "sampleBytes"
  );

  return (
    <div style={artVars} className="flex flex-col gap-4">
      <SetMasthead
        open={open}
        branches={snapshot.branches}
        live={snapshot.live}
        hasUncommitted={snapshot.saves.length > 0}
        hasArtwork={artwork !== null}
        artworkUrl={artworkUrl}
        timeSinceCommit={snapshot.timeSinceCommit}
        flushTop={flushTop}
      />
      {structure && (
        <SkylineReadout
          structure={structure}
          committed={snapshot.lastCommit !== null}
        />
      )}
      {snapshot.lastCommit !== null && snapshot.saves.length > 0 && (
        <DeepDiffTracks
          structure={structure}
          setKey={setKey}
          cacheKey={deepDiffCacheKey}
          hasSectionOrSampleChanges={hasSectionOrSampleChanges}
        />
      )}
      <IncomingLine snapshot={snapshot} signal={open.signal} />
      <StatusLines lines={liveLines(snapshot)} />
      <RenameProposals proposals={snapshot.renameProposals} />
      {snapshot.trackProposal && (
        <TrackProposalCard set={open.path} proposal={snapshot.trackProposal} />
      )}
      {open.repo === null ? (
        <UntrackedNotice
          open={open}
          hasRenameProposal={snapshot.renameProposals.some(
            (proposal) => proposal.newFile === open.path
          )}
        />
      ) : snapshot.saves.length > 0 ? (
        <CommitBox
          key={`${open.path}:${snapshot.lastCommit?.at ?? ""}`}
          set={open.path}
          clauses={snapshot.clauses}
          appDraft={snapshot.draft}
          firstCommit={snapshot.firstCommit}
          llm={snapshot.settings.llm}
          platform={snapshot.host.platform}
        />
      ) : (
        <NothingToCommit lastCommit={snapshot.lastCommit} />
      )}
      <RenderBand cards={snapshot.renders} />
      {snapshot.saves.length > 0 && (
        <SavesList
          saves={snapshot.saves}
          headMeta={headMeta}
          lastCommit={snapshot.lastCommit}
        />
      )}
    </div>
  );
}
