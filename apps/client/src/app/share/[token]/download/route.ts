import { proxyShareMedia } from "@/lib/share-proxy";
import type { NextRequest } from "next/server";

type Params = { params: Promise<{ token: string }> };

/** Everything the share plays, as one zip. */
export async function GET(request: NextRequest, { params }: Params) {
  const { token } = await params;
  return proxyShareMedia(
    request,
    `${encodeURIComponent(token)}/download`,
    "GET",
    []
  );
}
