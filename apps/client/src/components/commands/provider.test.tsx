import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { FormEvent, ReactNode } from "react";
import type { ActionContext } from "@/components/commands/types";
import type { ParsedRoute } from "@/lib/route-parser";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@workspace/ui/components/context-menu";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@workspace/ui/components/sheet";

// `CommandProvider` (below) pulls in the app's real hooks through
// `@/components/commands/index`'s `COMMANDS`; these stand in for the ones a
// server-rendered surface or a browser API backs, so the module can load and
// render under bun test. `mock.module` is not hoisted, so it must run before
// the dynamic imports at the bottom load the module graph.
const current = {
  value: null as { projectId: number; route: ParsedRoute } | null,
};
const shellProject = { id: null as number | null };
mock.module("@/components/layout/CurrentProjectProvider", () => ({
  useCurrentProjectId: () => shellProject.id,
}));
mock.module("@/hooks/use-current-route", () => ({
  useCurrentRoute: () => current.value,
}));
mock.module("@/components/command-palette/command-palette-context", () => ({
  useCommandPalette: () => ({ open: false, setOpen: mock() }),
}));
mock.module("@/components/music-player/player-hooks", () => ({
  useMusicPlayerStore: () => ({ actions: {} }),
  useCurrentTrack: () => null,
  useDuration: () => 0,
}));
mock.module("@/components/music-player/now-playing-context", () => ({
  useNowPlaying: () => ({
    open: false,
    setOpen: mock(),
    setView: mock(),
    view: "player",
  }),
}));
const setTheme = mock();
mock.module("@/components/theme/AppThemeProvider", () => ({
  useTheme: () => ({ resolvedTheme: "light", setTheme }),
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock() }),
  usePathname: () => "/project/1",
}));
mock.module("@workspace/ui/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => false,
}));
const toggleSidebar = mock();
mock.module("@workspace/ui/components/sidebar", () => ({
  useSidebar: () => ({ toggleSidebar }),
}));

const { DIALOG_SCOPE, defineCommands, defineScope, GLOBAL, NOW_PLAYING_SCOPE } =
  await import("@/components/commands/define");
const { QUEUE_SCOPE } = await import("@/components/commands/queue");
const NO_SURFACE = {};
const {
  CommandProjectRole,
  CommandProvider,
  CommandRegistry,
  CommandRouteTrack,
  ModalScopeBridge,
  useActionContext,
  useCommandScope,
  useCommands,
  useRunCommand,
} = await import("@/components/commands/provider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { hasUndo, toastActionResult, undoLast } =
  await import("@/lib/action-toast");

afterEach(cleanup);

const STUB_CONTEXT = {} as ActionContext;

const TEST_SCOPE = defineScope<{ value: string }>("test-scope");

const globalRun = mock();
const gatedRun = mock();
const scopedRun = mock();

const COMMANDS = [
  ...defineCommands(GLOBAL, [
    {
      id: "global-cmd",
      label: "Global",
      group: "General",
      keys: ["g"],
      run: globalRun,
    },
    {
      id: "gated-cmd",
      label: "Gated",
      group: "General",
      keys: ["x"],
      when: () => false,
      run: gatedRun,
    },
  ]),
  ...defineCommands(TEST_SCOPE, [
    {
      id: "scoped-cmd",
      label: "Scoped",
      group: "General",
      keys: ["s"],
      run: (ctx) => scopedRun(ctx.surface.value),
    },
  ]),
];

function press(key: string) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key }));
}

/** Runs `toggle-sidebar`, standing in for any global command a surface may silence. */
function pressGlobal() {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "b", ctrlKey: true })
  );
}

function Registry({ children }: { children: ReactNode }) {
  return (
    <CommandRegistry commands={COMMANDS} context={STUB_CONTEXT}>
      {children}
    </CommandRegistry>
  );
}

/** Pushes `TEST_SCOPE` with `value` for as long as it renders. */
function Pusher({ value, onTop = false }: { value: string; onTop?: boolean }) {
  useCommandScope(TEST_SCOPE, { value }, true, { onTop });
  return null;
}

/** Pushes a modal scope no command answers in, for as long as it renders. */
function Modal() {
  useCommandScope(DIALOG_SCOPE, NO_SURFACE, true, { modal: true });
  return null;
}

function Commands() {
  const commands = useCommands();
  return (
    <span data-testid="available">
      {commands
        .filter((command) => command.available)
        .map((command) => command.id)
        .join(",")}
    </span>
  );
}

describe("CommandRegistry", () => {
  afterEach(() => {
    globalRun.mockClear();
    gatedRun.mockClear();
    scopedRun.mockClear();
  });

  it("dispatches a keydown to the command bound to its combo", () => {
    render(<Registry>{null}</Registry>);

    press("g");

    expect(globalRun).toHaveBeenCalledTimes(1);
  });

  it("answers a scoped command only while its scope is pushed, with the innermost push's surface", () => {
    const { rerender } = render(<Registry>{null}</Registry>);
    press("s");
    expect(scopedRun).not.toHaveBeenCalled();

    rerender(
      <Registry>
        <Pusher value="outer" />
      </Registry>
    );
    press("s");
    expect(scopedRun).toHaveBeenLastCalledWith("outer");

    rerender(
      <Registry>
        <Pusher value="outer" />
        <Pusher value="inner" />
      </Registry>
    );
    press("s");
    expect(scopedRun).toHaveBeenLastCalledWith("inner");
  });

  it("keeps a `when: false` command unavailable and never runs it", () => {
    const { getByTestId } = render(
      <Registry>
        <Commands />
      </Registry>
    );

    expect(getByTestId("available").textContent).not.toContain("gated-cmd");

    press("x");
    expect(gatedRun).not.toHaveBeenCalled();
  });

  it("skips unavailable commands when invoked through run(id)", () => {
    const { result } = renderHook(() => useRunCommand(), {
      wrapper: ({ children }) => <Registry>{children}</Registry>,
    });

    result.current("gated-cmd");
    result.current("scoped-cmd");
    expect(gatedRun).not.toHaveBeenCalled();
    expect(scopedRun).not.toHaveBeenCalled();

    result.current("global-cmd");
    expect(globalRun).toHaveBeenCalledTimes(1);
  });

  it("silences every global command while a modal scope is pushed", () => {
    const { rerender } = render(
      <Registry>
        <Modal />
      </Registry>
    );

    press("g");
    expect(globalRun).not.toHaveBeenCalled();

    rerender(<Registry>{null}</Registry>);
    press("g");
    expect(globalRun).toHaveBeenCalledTimes(1);
  });

  it("keeps an `onTop` push innermost even after a modal push lands over it", () => {
    const { rerender } = render(
      <Registry>
        <Pusher value="outer" onTop />
      </Registry>
    );

    rerender(
      <Registry>
        <Pusher value="outer" onTop />
        <Modal />
      </Registry>
    );

    // The onTop push re-claims the top of the stack, so its own scope still
    // answers and the modal beneath it still silences the globals.
    press("s");
    expect(scopedRun).toHaveBeenLastCalledWith("outer");
    press("g");
    expect(globalRun).not.toHaveBeenCalled();
  });
});

describe("repeating the last command", () => {
  const repeatable = mock<(count: number) => void>();
  const plain = mock();
  const unavailable = mock();
  const gate = { open: true };

  const REPEAT_COMMANDS = defineCommands(GLOBAL, [
    {
      id: "repeatable-cmd",
      label: "Repeatable",
      group: "General",
      keys: ["r"],
      countable: true,
      repeatable: true,
      run: (ctx) => repeatable(ctx.count),
    },
    {
      id: "plain-cmd",
      label: "Plain",
      group: "General",
      keys: ["p"],
      run: plain,
    },
    {
      id: "gated-repeatable-cmd",
      label: "Gated repeatable",
      group: "General",
      keys: ["d"],
      repeatable: true,
      when: () => gate.open,
      run: unavailable,
    },
    {
      id: "repeat-cmd",
      label: "Repeat",
      group: "General",
      keys: ["."],
      run: (ctx) => ctx.repeatLast(),
    },
  ]);

  function RepeatRegistry({ children }: { children?: ReactNode }) {
    return (
      <CommandRegistry commands={REPEAT_COMMANDS} context={STUB_CONTEXT}>
        {children}
      </CommandRegistry>
    );
  }

  afterEach(() => {
    repeatable.mockClear();
    plain.mockClear();
    unavailable.mockClear();
    gate.open = true;
  });

  it("runs a repeatable command again with the count it last ran with and never records `.` itself", () => {
    render(<RepeatRegistry />);

    press(".");
    expect(repeatable).not.toHaveBeenCalled();

    press("3");
    press("r");
    expect(repeatable).toHaveBeenLastCalledWith(3);

    press(".");
    press(".");
    expect(repeatable).toHaveBeenCalledTimes(3);
    expect(repeatable).toHaveBeenLastCalledWith(3);

    press("r");
    press(".");
    expect(repeatable).toHaveBeenLastCalledWith(1);
  });

  it("does not record a command that is not repeatable", () => {
    render(<RepeatRegistry />);

    press("r");
    press("p");
    press(".");

    expect(plain).toHaveBeenCalledTimes(1);
    expect(repeatable).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the recorded command is unavailable now", () => {
    render(<RepeatRegistry />);

    press("d");
    expect(unavailable).toHaveBeenCalledTimes(1);

    gate.open = false;
    press(".");

    expect(unavailable).toHaveBeenCalledTimes(1);
  });

  it("records a command run from the palette's path with count 1", () => {
    function Runner() {
      const run = useRunCommand();
      return (
        <button type="button" onClick={() => run("repeatable-cmd")}>
          run
        </button>
      );
    }
    const { getByText } = render(
      <RepeatRegistry>
        <Runner />
      </RepeatRegistry>
    );

    getByText("run").click();
    press(".");

    expect(repeatable).toHaveBeenCalledTimes(2);
    expect(repeatable).toHaveBeenLastCalledWith(1);
  });
});

describe("commands gated on a toast offering Undo", () => {
  const undoable = defineCommands(GLOBAL, [
    {
      id: "undo-cmd",
      label: "Undo",
      group: "General",
      keys: ["u"],
      when: () => hasUndo(),
      run: () => undoLast(),
    },
  ]);

  it("becomes available while a toast offers Undo and unavailable once it is gone", async () => {
    const { getByTestId } = render(
      <CommandRegistry commands={undoable} context={STUB_CONTEXT}>
        <Commands />
      </CommandRegistry>
    );
    expect(getByTestId("available").textContent).toBe("");

    act(() => {
      toastActionResult({
        ok: true,
        message: "Archived",
        undo: async () => ({ ok: true, message: "Back" }),
      });
    });
    expect(getByTestId("available").textContent).toBe("undo-cmd");

    act(() => press("u"));
    expect(getByTestId("available").textContent).toBe("");
  });
});

describe("useCommandScope", () => {
  it("does nothing outside a CommandRegistry", () => {
    expect(() =>
      renderHook(() => useCommandScope(TEST_SCOPE, { value: "x" }, true))
    ).not.toThrow();
    expect(() =>
      renderHook(() =>
        useCommandScope(DIALOG_SCOPE, NO_SURFACE, true, { modal: true })
      )
    ).not.toThrow();
  });
});

describe("CommandProvider", () => {
  afterEach(() => {
    current.value = null;
    shellProject.id = null;
  });

  /** Reads the live `ActionContext` so tests can assert what the provider resolved. */
  function Probe() {
    const ctx = useActionContext();
    const commands = useCommands();
    const archiveAvailable =
      commands.find((c) => c.id === "archive-track")?.available ?? false;
    const unarchiveAvailable =
      commands.find((c) => c.id === "unarchive-track")?.available ?? false;
    return (
      <div>
        <span data-testid="project">{String(ctx.projectId)}</span>
        <span data-testid="can-edit">{ctx.canEdit ? "true" : "false"}</span>
        <span data-testid="route-track">
          {ctx.routeTrack
            ? `${ctx.routeTrack.id}:${ctx.routeTrack.title ?? ""}:${ctx.routeTrack.archived}`
            : "none"}
        </span>
        <span data-testid="archive-available">
          {archiveAvailable ? "true" : "false"}
        </span>
        <span data-testid="unarchive-available">
          {unarchiveAvailable ? "true" : "false"}
        </span>
      </div>
    );
  }

  it("ignores a published project role for a different project and adopts it once the project matches", () => {
    current.value = { projectId: 7, route: { kind: "project" } };
    const editorRole = "editor" as const;

    const { getByTestId, rerender } = render(
      <CommandProvider>
        <CommandProjectRole projectId={9} role={editorRole} />
        <Probe />
      </CommandProvider>
    );
    expect(getByTestId("can-edit").textContent).toBe("false");

    rerender(
      <CommandProvider>
        <CommandProjectRole projectId={7} role={editorRole} />
        <Probe />
      </CommandProvider>
    );
    expect(getByTestId("can-edit").textContent).toBe("true");
  });

  it("stays in the shell's project, with its role, on a page outside every project", () => {
    const editorRole = "editor" as const;
    current.value = { projectId: 7, route: { kind: "project" } };
    shellProject.id = 7;
    const { getByTestId, rerender } = render(
      <CommandProvider>
        <CommandProjectRole projectId={7} role={editorRole} />
        <Probe />
      </CommandProvider>
    );

    // The Notebook: no project in the URL, and the project's layout is gone.
    current.value = null;
    rerender(
      <CommandProvider>
        <Probe />
      </CommandProvider>
    );
    expect(getByTestId("project").textContent).toBe("7");
    expect(getByTestId("can-edit").textContent).toBe("true");

    shellProject.id = 9;
    rerender(
      <CommandProvider>
        <Probe />
      </CommandProvider>
    );
    expect(getByTestId("project").textContent).toBe("9");
    expect(getByTestId("can-edit").textContent).toBe("false");
  });

  it("publishes routeTrack from the active track route so archive and unarchive commands work without palette preloading", () => {
    current.value = { projectId: 7, route: { kind: "track", trackId: 42 } };
    const editorRole = "editor" as const;

    const { getByTestId, rerender } = render(
      <CommandProvider>
        <CommandProjectRole projectId={7} role={editorRole} />
        <CommandRouteTrack
          projectId={7}
          track={{ id: 42, title: "Low Tide", archived: false }}
        />
        <Probe />
      </CommandProvider>
    );

    expect(getByTestId("route-track").textContent).toBe("42:Low Tide:false");
    expect(getByTestId("archive-available").textContent).toBe("true");
    expect(getByTestId("unarchive-available").textContent).toBe("false");

    rerender(
      <CommandProvider>
        <CommandProjectRole projectId={7} role={editorRole} />
        <CommandRouteTrack
          projectId={7}
          track={{ id: 42, title: "Low Tide", archived: true }}
        />
        <Probe />
      </CommandProvider>
    );

    expect(getByTestId("route-track").textContent).toBe("42:Low Tide:true");
    expect(getByTestId("archive-available").textContent).toBe("false");
    expect(getByTestId("unarchive-available").textContent).toBe("true");
  });
});

describe("keybindings.client under CommandProvider", () => {
  afterEach(() => toggleSidebar.mockClear());

  function renderWithKeys(keys: Record<string, string[]>) {
    return render(
      <SettingsProvider
        initial={effectiveSettings({ "keybindings.client": keys }, "test")}
        userId="u1"
      >
        <CommandProvider>
          <span />
        </CommandProvider>
      </SettingsProvider>
    );
  }

  it("runs a rebound command on its new key and not its old one", () => {
    renderWithKeys({ "toggle-sidebar": ["mod+j"] });

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true })
    );
    expect(toggleSidebar).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "j", ctrlKey: true })
    );
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("ignores an override for an unknown command and preserves default bindings", () => {
    renderWithKeys({ nonsense: ["mod+j"] });

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true })
    );
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
  });
});

describe("a ui dialog under CommandProvider", () => {
  afterEach(() => toggleSidebar.mockClear());

  function pressMod(key: string) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true }));
  }

  it("silences a global command while open, and mod+Enter submits its form", () => {
    const onSubmit = mock((e: FormEvent) => e.preventDefault());

    function TestDialog({ open }: { open: boolean }) {
      return (
        <Dialog open={open}>
          <DialogContent>
            <DialogTitle>Rename track</DialogTitle>
            <form onSubmit={onSubmit}>
              <button type="submit">Save</button>
            </form>
          </DialogContent>
        </Dialog>
      );
    }

    const { rerender } = render(
      <CommandProvider>
        <TestDialog open={false} />
      </CommandProvider>
    );

    pressGlobal();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
    toggleSidebar.mockClear();

    rerender(
      <CommandProvider>
        <TestDialog open />
      </CommandProvider>
    );

    pressGlobal();
    expect(toggleSidebar).not.toHaveBeenCalled();

    pressMod("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("a ui sheet under CommandProvider", () => {
  afterEach(() => toggleSidebar.mockClear());

  function TestSheet({
    open,
    modalScope,
    children,
  }: {
    open: boolean;
    modalScope?: boolean;
    children?: ReactNode;
  }) {
    return (
      <Sheet open={open}>
        <SheetContent modalScope={modalScope}>
          <SheetTitle>Row actions</SheetTitle>
          {children}
        </SheetContent>
      </Sheet>
    );
  }

  const inProvider = (sheet: ReactNode) => (
    <CommandProvider>{sheet}</CommandProvider>
  );

  it("silences a global command while open and restores it on close", () => {
    const { rerender } = render(inProvider(<TestSheet open={false} />));

    pressGlobal();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
    toggleSidebar.mockClear();

    rerender(inProvider(<TestSheet open />));
    pressGlobal();
    expect(toggleSidebar).not.toHaveBeenCalled();

    rerender(inProvider(<TestSheet open={false} />));
    pressGlobal();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("leaves a global command live when it opts out of the modal scope", () => {
    render(inProvider(<TestSheet open modalScope={false} />));

    pressGlobal();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("answers a scope its own content pushes, above the sheet's modal push", () => {
    scopedRun.mockClear();
    render(
      <CommandRegistry commands={COMMANDS} context={STUB_CONTEXT}>
        <TestSheet open>
          <Pusher value="inside" />
        </TestSheet>
      </CommandRegistry>
    );

    press("s");
    expect(scopedRun).toHaveBeenCalledWith("inside");
  });

  describe("with a scope pushed inside the sheet that commands answer in through alsoIn", () => {
    const alsoInRun = mock();
    const WIDENED = defineCommands(
      GLOBAL,
      [
        {
          id: "widened-cmd",
          label: "Widened",
          group: "General",
          keys: ["w"],
          run: alsoInRun,
        },
      ],
      { alsoIn: [NOW_PLAYING_SCOPE] }
    );

    /** Pushes `NOW_PLAYING_SCOPE` for as long as it renders, as the sheet's own content does. */
    function InsideScope({ open }: { open: boolean }) {
      useCommandScope(NOW_PLAYING_SCOPE, undefined, open);
      return null;
    }

    const tree = (open: boolean, pushesScope = true) => (
      <CommandRegistry
        commands={[...COMMANDS, ...WIDENED]}
        context={STUB_CONTEXT}
      >
        <ModalScopeBridge>
          <TestSheet open={open}>
            <InsideScope open={open && pushesScope} />
          </TestSheet>
        </ModalScopeBridge>
      </CommandRegistry>
    );

    afterEach(() => {
      alsoInRun.mockClear();
      globalRun.mockClear();
    });

    it("answers widened commands only while their scope is pushed, silences plain globals while open, and restores both on close", () => {
      const { rerender } = render(tree(true, false));
      press("w");
      expect(alsoInRun).not.toHaveBeenCalled();

      rerender(tree(true, true));
      press("w");
      press("g");
      expect(alsoInRun).toHaveBeenCalledTimes(1);
      expect(globalRun).not.toHaveBeenCalled();

      rerender(tree(false));
      press("w");
      press("g");
      expect(alsoInRun).toHaveBeenCalledTimes(2);
      expect(globalRun).toHaveBeenCalledTimes(1);
    });
  });
});

describe("popup primitives under CommandProvider", () => {
  afterEach(() => {
    toggleSidebar.mockClear();
    globalRun.mockClear();
    scopedRun.mockClear();
  });

  function pressMod(key: string) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true }));
  }

  type PopupProps = { open: boolean; modalScope?: boolean };

  const POPUPS: Array<{
    name: string;
    renderPopup: (props: PopupProps) => ReactNode;
  }> = [
    {
      name: "DropdownMenuContent",
      renderPopup: ({ open, modalScope }) => (
        <DropdownMenu open={open}>
          <DropdownMenuTrigger>Open</DropdownMenuTrigger>
          <DropdownMenuContent modalScope={modalScope}>
            <DropdownMenuItem>Archive</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
    {
      name: "ContextMenuContent",
      renderPopup: ({ open, modalScope }) => (
        <ContextMenu open={open}>
          <ContextMenuTrigger>Row</ContextMenuTrigger>
          <ContextMenuContent modalScope={modalScope}>
            <ContextMenuItem>Archive</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ),
    },
    {
      name: "SelectContent",
      renderPopup: ({ open, modalScope }) => (
        <Select open={open} items={[{ value: "a", label: "Alpha" }]}>
          <SelectTrigger>
            <SelectValue placeholder="Pick" />
          </SelectTrigger>
          <SelectContent modalScope={modalScope}>
            <SelectItem value="a">Alpha</SelectItem>
          </SelectContent>
        </Select>
      ),
    },
    {
      name: "PopoverContent",
      renderPopup: ({ open, modalScope }) => (
        <Popover open={open}>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent modalScope={modalScope}>
            <p>Details</p>
          </PopoverContent>
        </Popover>
      ),
    },
  ];

  for (const { name, renderPopup } of POPUPS) {
    describe(name, () => {
      it("silences global commands while open and restores them on close and unmount", () => {
        const { rerender } = render(
          <CommandProvider>{renderPopup({ open: false })}</CommandProvider>
        );

        pressGlobal();
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
        toggleSidebar.mockClear();

        rerender(
          <CommandProvider>{renderPopup({ open: true })}</CommandProvider>
        );
        pressGlobal();
        expect(toggleSidebar).not.toHaveBeenCalled();

        rerender(
          <CommandProvider>{renderPopup({ open: false })}</CommandProvider>
        );
        pressGlobal();
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
        toggleSidebar.mockClear();

        rerender(
          <CommandProvider>{renderPopup({ open: true })}</CommandProvider>
        );
        pressGlobal();
        expect(toggleSidebar).not.toHaveBeenCalled();

        rerender(<CommandProvider>{null}</CommandProvider>);
        pressGlobal();
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
      });

      it("silences background scoped commands while open and restores them on close", () => {
        const tree = (open: boolean) => (
          <CommandRegistry commands={COMMANDS} context={STUB_CONTEXT}>
            <ModalScopeBridge>
              <Pusher value="table" />
              {renderPopup({ open })}
            </ModalScopeBridge>
          </CommandRegistry>
        );

        const { rerender } = render(tree(false));
        press("s");
        expect(scopedRun).toHaveBeenCalledWith("table");
        scopedRun.mockClear();

        rerender(tree(true));
        press("s");
        press("g");
        expect(scopedRun).not.toHaveBeenCalled();
        expect(globalRun).not.toHaveBeenCalled();

        rerender(tree(false));
        press("s");
        expect(scopedRun).toHaveBeenCalledWith("table");
      });

      it("leaves background shortcuts active when modalScope={false}", () => {
        render(
          <CommandProvider>
            {renderPopup({ open: true, modalScope: false })}
          </CommandProvider>
        );

        pressGlobal();
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
      });
    });
  }

  it("clears a pending chord when a popup opens", () => {
    const chordRun = mock();
    const CHORD_COMMANDS = defineCommands(GLOBAL, [
      {
        id: "chord-cmd",
        label: "Chord",
        group: "General",
        keys: ["g t"],
        run: chordRun,
      },
    ]);

    const tree = (open: boolean) => (
      <CommandRegistry commands={CHORD_COMMANDS} context={STUB_CONTEXT}>
        <ModalScopeBridge>
          <DropdownMenu open={open}>
            <DropdownMenuTrigger>Open</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>Action</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ModalScopeBridge>
      </CommandRegistry>
    );

    const { rerender } = render(tree(false));
    press("g");

    rerender(tree(true));
    rerender(tree(false));

    press("t");
    expect(chordRun).not.toHaveBeenCalled();

    press("g");
    press("t");
    expect(chordRun).toHaveBeenCalledTimes(1);
  });

  it("blocks parent dialog mod+Enter confirmation while a nested Select or DropdownMenu is open and restores it on close", () => {
    const onSubmit = mock((e: FormEvent) => e.preventDefault());

    function DialogWithPopups({
      selectOpen,
      menuOpen,
    }: {
      selectOpen: boolean;
      menuOpen: boolean;
    }) {
      return (
        <Dialog open>
          <DialogContent>
            <DialogTitle>Edit track</DialogTitle>
            <form onSubmit={onSubmit}>
              <Select
                open={selectOpen}
                items={[{ value: "a", label: "Alpha" }]}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pick" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="a">Alpha</SelectItem>
                </SelectContent>
              </Select>
              <DropdownMenu open={menuOpen}>
                <DropdownMenuTrigger>More</DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem>Reset</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="submit">Save</button>
            </form>
          </DialogContent>
        </Dialog>
      );
    }

    const { rerender } = render(
      <CommandProvider>
        <DialogWithPopups selectOpen={false} menuOpen={false} />
      </CommandProvider>
    );

    pressMod("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    onSubmit.mockClear();

    rerender(
      <CommandProvider>
        <DialogWithPopups selectOpen menuOpen={false} />
      </CommandProvider>
    );
    pressMod("Enter");
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <CommandProvider>
        <DialogWithPopups selectOpen={false} menuOpen={false} />
      </CommandProvider>
    );
    pressMod("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    onSubmit.mockClear();

    rerender(
      <CommandProvider>
        <DialogWithPopups selectOpen={false} menuOpen />
      </CommandProvider>
    );
    pressMod("Enter");
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <CommandProvider>
        <DialogWithPopups selectOpen={false} menuOpen={false} />
      </CommandProvider>
    );
    pressMod("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("silences global commands while PopoverContent is open while keeping nested QUEUE_SCOPE commands active", () => {
    const next = mock();

    function QueueScopeChild() {
      useCommandScope(
        QUEUE_SCOPE,
        {
          next,
          previous: null,
          remove: null,
          jump: null,
        },
        true
      );
      return <p>Queue items</p>;
    }

    const { rerender } = render(
      <CommandProvider>
        <Popover open={false}>
          <PopoverTrigger>Queue</PopoverTrigger>
          <PopoverContent>
            <QueueScopeChild />
          </PopoverContent>
        </Popover>
      </CommandProvider>
    );

    pressGlobal();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
    toggleSidebar.mockClear();

    rerender(
      <CommandProvider>
        <Popover open>
          <PopoverTrigger>Queue</PopoverTrigger>
          <PopoverContent>
            <QueueScopeChild />
          </PopoverContent>
        </Popover>
      </CommandProvider>
    );

    pressGlobal();
    expect(toggleSidebar).not.toHaveBeenCalled();

    press("j");
    expect(next).toHaveBeenCalledTimes(1);
  });
});
