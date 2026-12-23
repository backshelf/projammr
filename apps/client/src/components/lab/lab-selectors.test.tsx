import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const {
  PlayerStoreContext,
  useLabAuditions,
  useLabBypass,
  useLabComp,
  useLabDirty,
  useLabEq,
  useLabReverb,
  useLabSpeedPitch,
} = await import("@/components/music-player/player-hooks");
const { createPlayerStore } =
  await import("@/components/music-player/player-store");

afterEach(cleanup);

describe("granular Lab store selectors", () => {
  it("re-renders only the targeted Lab module when a control changes", () => {
    const store = createPlayerStore({ persist: null });
    const renders = {
      eq: 0,
      comp: 0,
      reverb: 0,
      speedPitch: 0,
      auditions: 0,
      bypass: 0,
      dirty: 0,
    };

    function EqProbe() {
      renders.eq++;
      const eq = useLabEq();
      return <span data-testid="eq">{eq.bands[0]?.gainDb}</span>;
    }

    function CompProbe() {
      renders.comp++;
      const comp = useLabComp();
      return <span data-testid="comp">{comp.thresholdDb}</span>;
    }

    function ReverbProbe() {
      renders.reverb++;
      const reverb = useLabReverb();
      return <span data-testid="reverb">{reverb.wet}</span>;
    }

    function SpeedPitchProbe() {
      renders.speedPitch++;
      const { speed, pitch } = useLabSpeedPitch();
      return (
        <span data-testid="speed-pitch">
          {speed}:{pitch}
        </span>
      );
    }

    function AuditionsProbe() {
      renders.auditions++;
      const auditions = useLabAuditions();
      return <span data-testid="auditions">{auditions.stereo}</span>;
    }

    function BypassProbe() {
      renders.bypass++;
      const bypass = useLabBypass();
      return <span data-testid="bypass">{String(bypass)}</span>;
    }

    function DirtyProbe() {
      renders.dirty++;
      const dirty = useLabDirty();
      return <span data-testid="dirty">{String(dirty)}</span>;
    }

    render(
      <PlayerStoreContext value={store}>
        <EqProbe />
        <CompProbe />
        <ReverbProbe />
        <SpeedPitchProbe />
        <AuditionsProbe />
        <BypassProbe />
        <DirtyProbe />
      </PlayerStoreContext>
    );

    expect(renders).toEqual({
      eq: 1,
      comp: 1,
      reverb: 1,
      speedPitch: 1,
      auditions: 1,
      bypass: 1,
      dirty: 1,
    });

    // Adjusting compressor re-renders Comp and transitions dirty (false -> true),
    // leaving EQ, Reverb, SpeedPitch, Auditions, and Bypass untouched.
    act(() => {
      store.actions.setComp({ thresholdDb: -12 });
    });
    expect(renders).toEqual({
      eq: 1,
      comp: 2,
      reverb: 1,
      speedPitch: 1,
      auditions: 1,
      bypass: 1,
      dirty: 2,
    });

    // Further compressor drag moves do not re-render even DirtyProbe (still true).
    act(() => {
      store.actions.setComp({ thresholdDb: -24 });
    });
    expect(renders).toEqual({
      eq: 1,
      comp: 3,
      reverb: 1,
      speedPitch: 1,
      auditions: 1,
      bypass: 1,
      dirty: 2,
    });

    // Adjusting Reverb re-renders only ReverbProbe.
    act(() => {
      store.actions.setReverb({ wet: 0.35 });
    });
    expect(renders).toEqual({
      eq: 1,
      comp: 3,
      reverb: 2,
      speedPitch: 1,
      auditions: 1,
      bypass: 1,
      dirty: 2,
    });

    // Adjusting Speed re-renders only SpeedPitchProbe.
    act(() => {
      store.actions.setSpeed(1.25);
    });
    expect(renders).toEqual({
      eq: 1,
      comp: 3,
      reverb: 2,
      speedPitch: 2,
      auditions: 1,
      bypass: 1,
      dirty: 2,
    });

    // Adjusting EQ re-renders only EqProbe.
    act(() => {
      store.actions.setEqBand(1, { gainDb: 3 });
    });
    expect(renders).toEqual({
      eq: 2,
      comp: 3,
      reverb: 2,
      speedPitch: 2,
      auditions: 1,
      bypass: 1,
      dirty: 2,
    });

    // Toggling bypass re-renders only BypassProbe.
    act(() => {
      store.actions.setLabBypass(true);
    });
    expect(renders).toEqual({
      eq: 2,
      comp: 3,
      reverb: 2,
      speedPitch: 2,
      auditions: 1,
      bypass: 2,
      dirty: 2,
    });

    store.destroy();
  });
});
