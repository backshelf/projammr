import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const refresh = mock();
const POST = mock();
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh }),
}));
mock.module("@/lib/browser-api", () => ({ browserApi: { POST } }));

const { ShareUnlock } = await import("./ShareUnlock");
const { ShareVisit } = await import("./ShareVisit");

afterEach(() => {
  cleanup();
  refresh.mockClear();
  POST.mockReset();
  sessionStorage.clear();
});

const answer = (status: number, error?: unknown) => ({
  response: new Response(null, { status }),
  error,
});

const tryPassword = async (value: string) => {
  fireEvent.change(screen.getByLabelText("Password"), { target: { value } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
  });
};

describe("ShareUnlock", () => {
  it("says a wrong password is wrong, and reads the page again after the right one", async () => {
    render(<ShareUnlock token="tok" />);

    POST.mockResolvedValueOnce(answer(403, { code: "wrong_password" }));
    await tryPassword("nope");
    expect(screen.getByRole("alert").textContent).toContain(
      "That password isn't right"
    );
    expect(refresh).not.toHaveBeenCalled();

    POST.mockResolvedValueOnce(answer(204));
    await tryPassword("open sesame");
    expect(POST).toHaveBeenLastCalledWith("/api/share/{token}/unlock", {
      params: { path: { token: "tok" } },
      body: { password: "open sesame" },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("lets the page say so when the link has been turned off meanwhile", async () => {
    render(<ShareUnlock token="tok" />);
    POST.mockResolvedValueOnce(answer(410, { code: "revoked" }));
    await tryPassword("open sesame");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("ShareVisit", () => {
  it("reports one visit for a tab, however often the page is opened in it", () => {
    POST.mockResolvedValue(answer(204));
    render(<ShareVisit token="tok" />).unmount();
    render(<ShareVisit token="tok" />);
    expect(POST).toHaveBeenCalledTimes(1);
    render(<ShareVisit token="other" />);
    expect(POST).toHaveBeenCalledTimes(2);
  });
});
