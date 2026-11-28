import { describe, expect, it } from "bun:test";
import { REGISTRATION_MODES as SETTINGS_REGISTRATION_MODES } from "@workspace/settings/groups/instance-access";
import { AUDIO_EXTENSIONS as SERVER_AUDIO_EXTENSIONS } from "@workspace/settings/groups/instance-limits";
import {
  rawCommentTargetEnum,
  rawEntityKindEnum,
  rawInstanceRoleEnum,
  rawMemberRoleEnum,
  rawSavedViewKindEnum,
} from "server/src/db/schema/enums.js";
import { DAW_CAPABILITIES as SERVER_DAW_CAPABILITIES } from "server/src/db/schema/sessions.js";
import { collectionFilterSchema } from "server/src/entities/collection/filters.js";
import { sessionFilterSchema } from "server/src/entities/session/filters.js";
import { trackFilterSchema } from "server/src/entities/track/filters.js";
import {
  AUDIO_EXTENSIONS,
  COLLECTION_FILTER_PARAMS,
  COMMENT_TARGETS,
  DAW_CAPABILITIES,
  ENTITY_KINDS,
  INSTANCE_ROLES,
  MEMBER_ROLES,
  REGISTRATION_MODES,
  SAVED_VIEW_KINDS,
  SESSION_FILTER_PARAMS,
  TRACK_FILTER_PARAMS,
} from "./enums";

describe("generated API enums and filter params stay in sync with server sources", () => {
  it("matches every server enum array", () => {
    expect([...MEMBER_ROLES]).toEqual([...rawMemberRoleEnum]);
    expect([...INSTANCE_ROLES]).toEqual([...rawInstanceRoleEnum]);
    expect([...REGISTRATION_MODES]).toEqual([...SETTINGS_REGISTRATION_MODES]);
    expect([...ENTITY_KINDS]).toEqual([...rawEntityKindEnum]);
    expect([...COMMENT_TARGETS]).toEqual([...rawCommentTargetEnum]);
    expect([...SAVED_VIEW_KINDS]).toEqual([...rawSavedViewKindEnum]);
    expect([...AUDIO_EXTENSIONS]).toEqual([...SERVER_AUDIO_EXTENSIONS]);
    expect([...DAW_CAPABILITIES]).toEqual([...SERVER_DAW_CAPABILITIES]);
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
