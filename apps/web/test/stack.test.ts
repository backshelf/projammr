import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import {
  ROUTES,
  type ServiceName,
  SERVICES,
  VOLUMES,
} from "../src/components/docs/stack";

const root = join(import.meta.dir, "..", "..", "..");
const read = (file: string) => Bun.file(join(root, file)).text();

type ComposeService = {
  ports?: string[];
  depends_on?: Record<string, unknown>;
  profiles?: string[];
  volumes?: string[];
  environment?: Record<string, string | null>;
};
type ComposeFile = {
  services: Record<string, ComposeService>;
  volumes: Record<string, unknown>;
};

const names = Object.keys(SERVICES) as ServiceName[];

type ServeConfig = {
  Web: Record<string, { Handlers: Record<string, { Proxy: string }> }>;
  AllowFunnel?: Record<string, boolean>;
};

describe("stack docs vs deployment configs", () => {
  it("matches docker-compose.yml services, ports, dependencies, profiles, volumes, and DB port", async () => {
    const file = Bun.YAML.parse(
      await read("docker-compose.yml")
    ) as ComposeFile;
    const { services } = file;

    expect(Object.keys(services).sort()).toEqual([...names].sort());
    for (const name of names) {
      expect(SERVICES[name].published, `${name} ports`).toEqual(
        services[name]?.ports ?? []
      );
      expect(
        Object.keys(services[name]?.depends_on ?? {}),
        `${name} depends_on`
      ).toEqual(SERVICES[name].after ? [SERVICES[name].after] : []);
      expect(services[name]?.profiles ?? [], `${name} profiles`).toEqual(
        SERVICES[name].profile ? [SERVICES[name].profile] : []
      );
    }

    expect(VOLUMES.map((volume) => volume.name).sort()).toEqual(
      Object.keys(file.volumes).sort()
    );
    const mounted = names.flatMap((service) =>
      (services[service]?.volumes ?? [])
        .filter((entry) => !entry.startsWith("."))
        .map((entry) => {
          const [volume, , mode] = entry.split(":");
          return `${volume} ${service} ${mode === "ro"}`;
        })
    );
    const drawn = VOLUMES.flatMap((volume) =>
      volume.mounts.map(
        (mount) => `${volume.name} ${mount.service} ${mount.readOnly}`
      )
    );
    expect(drawn.sort()).toEqual(mounted.sort());
    expect(services.api?.environment?.DATABASE_URL).toContain(
      `@db:${SERVICES.db.port}/`
    );
  });

  it("matches Caddyfile routes/rewrites and Dockerfile exposed ports", async () => {
    const [caddyfile, dockerfile] = await Promise.all([
      read("Caddyfile"),
      read("Dockerfile"),
    ]);
    for (const route of ROUTES) {
      if (route.path) {
        expect(caddyfile).toMatch(
          new RegExp(`handle(_path)? ${route.path.replace("*", "\\*")} \\{`)
        );
      }
    }
    expect(caddyfile).toContain("handle /api {");
    expect(caddyfile).toContain("rewrite * /static{uri}");
    expect(caddyfile).toContain("redir https://{host}{uri} 308");
    for (const name of ["api", "web"] as const) {
      const port = SERVICES[name].port;
      expect(caddyfile).toContain(`reverse_proxy ${name}:${port}`);
      expect(dockerfile).toContain(`EXPOSE ${port}`);
    }
  });

  it("matches tailscale-serve.json HTTPS proxy routes", async () => {
    const config = JSON.parse(
      await read("tailscale-serve.json")
    ) as ServeConfig;
    const sites = Object.values(config.Web);
    expect(sites).toHaveLength(1);
    const handlers = sites[0]!.Handlers;

    const mount = (path: string | null) => path?.replace(/\/\*$/, "") ?? "/";
    const https = ROUTES.filter((route) => route.scheme === "https");
    expect(Object.keys(handlers).sort()).toEqual(
      https.map((route) => mount(route.path)).sort()
    );
    for (const route of https) {
      const service = route.service as ServiceName;
      expect(handlers[mount(route.path)]?.Proxy, mount(route.path)).toStartWith(
        `http://${service}:${SERVICES[service].port}`
      );
    }
    expect(handlers["/api"]?.Proxy).toBe(`http://api:${SERVICES.api.port}/api`);
    expect(handlers["/media"]?.Proxy).toBe(
      `http://api:${SERVICES.api.port}/static`
    );
    expect(config.AllowFunnel?.["${TS_CERT_DOMAIN}:443"]).toBe(false);
    expect(
      Object.values(config.AllowFunnel ?? {}).every(
        (enabled) => enabled === false
      )
    ).toBe(true);

    const tailscaleDoc = await read(
      "apps/web/src/content/docs/docs/self-hosting/tailscale.mdx"
    );
    expect(tailscaleDoc).toContain("docker compose down --remove-orphans");
    expect(tailscaleDoc).toContain("AllowFunnel");
  });
});
