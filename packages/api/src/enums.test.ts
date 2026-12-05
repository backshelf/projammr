import { describe, expect, it } from "bun:test";
import { REGISTRATION_MODES as SETTINGS_REGISTRATION_MODES } from "@workspace/settings/groups/instance-access";
import { AUDIO_EXTENSIONS as SERVER_AUDIO_EXTENSIONS } from "@workspace/settings/groups/instance-limits";
import {
  rawActivityActionEnum,
  rawCommentTargetEnum,
  rawEntityKindEnum,
  rawInstanceRoleEnum,
  rawJobKindEnum,
  rawJobStatusEnum,
  rawLabelTargetEnum,
  rawMemberRoleEnum,
  rawSavedViewKindEnum,
} from "server/src/db/schema/enums.js";
import {
  SAMPLE_KINDS as SERVER_SAMPLE_KINDS,
  SAMPLE_STATUSES as SERVER_SAMPLE_STATUSES,
} from "server/src/db/schema/samples.js";
import { DAW_CAPABILITIES as SERVER_DAW_CAPABILITIES } from "server/src/db/schema/sessions.js";
import { collectionFilterSchema } from "server/src/entities/collection/filters.js";
import { sessionFilterSchema } from "server/src/entities/session/filters.js";
import { trackFilterSchema } from "server/src/entities/track/filters.js";
import { MEASURE_NAMES as SERVER_MEASURE_NAMES } from "server/src/entities/track-audio/measures.js";
import pkg from "../package.json";
import {
  ACTIVITY_ACTIONS,
  AUDIO_EXTENSIONS,
  COLLECTION_FILTER_PARAMS,
  COMMENT_TARGETS,
  DAW_CAPABILITIES,
  ENTITY_KINDS,
  INSTANCE_ROLES,
  JOB_KINDS,
  JOB_STATUSES,
  LABEL_TARGETS,
  MEASURE_NAMES,
  MEMBER_ROLES,
  REGISTRATION_MODES,
  SAMPLE_KINDS,
  SAMPLE_STATUSES,
  SAVED_VIEW_KINDS,
  SESSION_FILTER_PARAMS,
  TRACK_FILTER_PARAMS,
} from "./enums";

describe("generated API enums and filter params stay in sync with server sources", () => {
  it("matches all 15 server enum arrays", () => {
    expect([...MEMBER_ROLES]).toEqual([...rawMemberRoleEnum]);
    expect([...INSTANCE_ROLES]).toEqual([...rawInstanceRoleEnum]);
    expect([...REGISTRATION_MODES]).toEqual([...SETTINGS_REGISTRATION_MODES]);
    expect([...ENTITY_KINDS]).toEqual([...rawEntityKindEnum]);
    expect([...COMMENT_TARGETS]).toEqual([...rawCommentTargetEnum]);
    expect([...LABEL_TARGETS]).toEqual([...rawLabelTargetEnum]);
    expect([...SAVED_VIEW_KINDS]).toEqual([...rawSavedViewKindEnum]);
    expect([...ACTIVITY_ACTIONS]).toEqual([...rawActivityActionEnum]);
    expect([...JOB_KINDS]).toEqual([...rawJobKindEnum]);
    expect([...JOB_STATUSES]).toEqual([...rawJobStatusEnum]);
    expect([...AUDIO_EXTENSIONS]).toEqual([...SERVER_AUDIO_EXTENSIONS]);
    expect([...MEASURE_NAMES]).toEqual([...SERVER_MEASURE_NAMES]);
    expect([...DAW_CAPABILITIES]).toEqual([...SERVER_DAW_CAPABILITIES]);
    expect([...SAMPLE_KINDS]).toEqual([...SERVER_SAMPLE_KINDS]);
    expect([...SAMPLE_STATUSES]).toEqual([...SERVER_SAMPLE_STATUSES]);
  });

  it("declares @workspace/settings as a runtime dependency of @workspace/api", () => {
    expect(pkg.dependencies).toHaveProperty("@workspace/settings");
  });

  it("matches every listing filter schema", () => {
    expect<string[]>([...TRACK_FILTER_PARAMS]).toEqual(
      Object.keys(trackFilterSchema.shape)
    );
    expect<string[]>([...COLLECTION_FILTER_PARAMS]).toEqual(
      Object.keys(collectionFilterSchema.shape)
    );
    expect<string[]>([...SESSION_FILTER_PARAMS]).toEqual(
      Object.keys(sessionFilterSchema.shape)
    );
  });
});
