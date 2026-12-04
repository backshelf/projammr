import { z, type ZodType } from "zod";
import type { Actor, Scope } from "./actor.js";
import {
  assertValidToolAuth,
  authorizeTool,
  type ToolAuth,
  type ToolAuthResult,
} from "./authorize.js";

/**
 * A tool the registry can register: its gating OAuth scope, declarative
 * authorization policy, and Zod input/output, typed at the call site that
 * builds it. `defineTool` validates `auth`, wraps `run` so authorization runs
 * before the handler, and widens the spec to `AnyToolSpec` for storage in a
 * module's array alongside every other tool.
 */
export type ToolSpec<
  I extends ZodType = ZodType,
  O extends ZodType = ZodType,
  A extends ToolAuth<NoInfer<z.infer<I>>> = ToolAuth<NoInfer<z.infer<I>>>,
> = {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  auth: A;
  /** Marks the tool as destructive, so the client confirms with the user before calling it. */
  destructive?: boolean;
  /** Repeating the call with the same input leaves the same state. */
  idempotent?: boolean;
  input: I;
  output: O;
  run: (
    actor: Actor,
    input: NoInfer<z.infer<I>>,
    gate: ToolAuthResult<A>
  ) => Promise<z.infer<O>>;
};

/** A `ToolSpec` as stored in a module's array, its input/output types erased for uniform storage. */
export type AnyToolSpec = {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  auth: ToolAuth<unknown>;
  destructive?: boolean;
  idempotent?: boolean;
  input: ZodType;
  output: ZodType;
  run: (actor: Actor, input: unknown) => Promise<unknown>;
};

/**
 * Types a tool spec at its definition site — `input`, `output`, `auth` and
 * `run` are checked against each other before the spec widens to `AnyToolSpec`
 * for storage in a module's array alongside every other tool. Wraps `run` so
 * `auth` is always enforced before the tool handler executes.
 */
export function defineTool<
  I extends ZodType,
  O extends ZodType,
  const A extends ToolAuth<NoInfer<z.infer<I>>>,
>(spec: ToolSpec<I, O, A>): AnyToolSpec {
  assertValidToolAuth(spec.name, spec.auth);
  const { run, auth, ...rest } = spec;
  return {
    ...rest,
    auth: auth as ToolAuth<unknown>,
    run: async (actor, input) => {
      const gate = await authorizeTool(actor, auth, input as z.infer<I>);
      return run(actor, input as z.infer<I>, gate as ToolAuthResult<A>);
    },
  };
}

/** A resource the registry can register: a URI (template) and the read it shares with a tool. */
export type ResourceSpec = {
  /** A URI, e.g. `projammr://projects`, or a template, e.g. `projammr://projects/{projectId}`. */
  template: string;
  name: string;
  title: string;
  description: string;
  mimeType: "text/markdown" | "application/json";
  read: (actor: Actor, params: Record<string, string>) => Promise<string>;
};

/** Types a resource spec at its definition site; a resource module exports an array of these. */
export function defineResource(spec: ResourceSpec): ResourceSpec {
  return spec;
}
