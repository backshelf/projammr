import {
  declareRoute,
  pattern,
  type RouteDeclaration,
} from "@/lib/route-pattern";

/** The project's own routes: its root, its feedback, its plugin and sample lists, its
 *  repos' pages and its trash. */
export const projectRoutes: readonly RouteDeclaration[] = [
  declareRoute({
    kind: "project",
    entity: "project",
    shows: "row",
    ...pattern<"project">([]),
  }),
  declareRoute({
    kind: "feedback",
    ...pattern<"feedback">([{ literal: "feedback" }]),
  }),
  declareRoute({
    kind: "plugins",
    ...pattern<"plugins">([{ literal: "plugins" }]),
  }),
  declareRoute({
    kind: "samples",
    ...pattern<"samples">([{ literal: "samples" }]),
  }),
  declareRoute({
    kind: "repos",
    ...pattern<"repos">([{ literal: "repos" }]),
  }),
  declareRoute({
    kind: "repo",
    ...pattern<"repo">([{ literal: "repo", param: "repoId" }]),
  }),
  declareRoute({
    kind: "trash",
    ...pattern<"trash">([{ literal: "trash" }]),
  }),
];
