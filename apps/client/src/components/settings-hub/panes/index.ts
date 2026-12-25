import { AboutPane } from "./AboutPane";
import { AccountPane } from "./AccountPane";
import { AssetsPane } from "./AssetsPane";
import { InstanceChangesPane, ProjectChangesPane } from "./ChangesPanes";
import { DangerPane } from "./DangerPane";
import { DevicesPane } from "./DevicesPane";
import { ExportPane } from "./ExportPane";
import { FieldsPane } from "./FieldsPane";
import { ImagesPane } from "./ImagesPane";
import { LabelsPane } from "./LabelsPane";
import { MachinesPane } from "./MachinesPane";
import { MembersPane } from "./MembersPane";
import { PrioritiesPane } from "./PrioritiesPane";
import { RelationTypesPane } from "./RelationTypesPane";
import { SettingsFilePane } from "./SettingsFilePane";
import { ShareLinksPane } from "./ShareLinksPane";
import { StatusesPane } from "./StatusesPane";
import { StoragePane } from "./StoragePane";
import { UsersPane } from "./UsersPane";
import type { HubPaneKey } from "./catalogue";
import type { HubPaneContent } from "./types";

/** What each pane in the catalogue shows. */
const CONTENT: Readonly<Record<HubPaneKey, HubPaneContent>> = {
  "personal/account": AccountPane,
  "personal/export": SettingsFilePane,
  "project/statuses": StatusesPane,
  "project/labels": LabelsPane,
  "project/relation-types": RelationTypesPane,
  "project/priorities": PrioritiesPane,
  "project/fields": FieldsPane,
  "project/images": ImagesPane,
  "project/assets": AssetsPane,
  "project/members": MembersPane,
  "project/export": ExportPane,
  "project/share-links": ShareLinksPane,
  "project/changes": ProjectChangesPane,
  "project/danger": DangerPane,
  "instance/users": UsersPane,
  "instance/machines": MachinesPane,
  "instance/storage": StoragePane,
  "instance/about": AboutPane,
  "instance/changes": InstanceChangesPane,
  "devices/devices": DevicesPane,
};

/** The same by any `<section>/<id>`, which a URL may name with no pane behind it. */
export const PANE_CONTENT: Readonly<Partial<Record<string, HubPaneContent>>> =
  CONTENT;
