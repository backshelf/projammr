import { useState, type JSX } from "react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs";
import { cn } from "@workspace/ui/lib/utils";

import type { Snapshot } from "../ipc";
import type { SettingsTab } from "../panel-actions";
import { PanelHead } from "../panel-head";
import { AiTab } from "../settings/ai-tab";
import { BouncesTab } from "../settings/bounces-tab";
import { GeneralTab } from "../settings/general-tab";
import { LiveTab } from "../settings/live-tab";

/** Everything the app lets the person change, grouped into compact tabs inside the 400px popover. */
export function Settings({
  snapshot,
  initialTab = "general",
  flushTop = true,
}: {
  snapshot: Pick<
    Snapshot,
    "host" | "auth" | "machine" | "settings" | "script" | "permissions"
  >;
  initialTab?: SettingsTab;
  flushTop?: boolean;
}): JSX.Element {
  const platform = snapshot.host.platform;
  const [tabState, setTabState] = useState<{
    initial: SettingsTab;
    tab: SettingsTab;
  }>({ initial: initialTab, tab: initialTab });
  const tab = tabState.initial === initialTab ? tabState.tab : initialTab;

  return (
    <Tabs
      value={tab}
      onValueChange={(next) =>
        setTabState({ initial: initialTab, tab: next as SettingsTab })
      }
      className="flex flex-col gap-3"
    >
      <div
        className={cn(
          "sticky top-0 z-10 -mx-4 flex flex-col gap-2 border-b border-rule bg-paper px-4",
          flushTop ? "-mt-4 pt-4" : "pt-1"
        )}
      >
        <PanelHead title="Settings" back />
        <TabsList variant="line" className="w-full justify-start">
          <TabsTrigger value="general" className="flex-none px-2.5">
            General
          </TabsTrigger>
          <TabsTrigger value="bounces" className="flex-none px-2.5">
            Bounces
          </TabsTrigger>
          <TabsTrigger value="live" className="flex-none px-2.5">
            Live
          </TabsTrigger>
          <TabsTrigger value="ai" className="flex-none px-2.5">
            AI
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="general" className="flex flex-col">
        <GeneralTab snapshot={snapshot} platform={platform} />
      </TabsContent>

      <TabsContent value="bounces" className="flex flex-col">
        <BouncesTab snapshot={snapshot} platform={platform} />
      </TabsContent>

      <TabsContent value="live" className="flex flex-col">
        <LiveTab snapshot={snapshot} platform={platform} />
      </TabsContent>

      <TabsContent value="ai" className="flex flex-col">
        <AiTab llm={snapshot.settings.llm} platform={platform} />
      </TabsContent>
    </Tabs>
  );
}
