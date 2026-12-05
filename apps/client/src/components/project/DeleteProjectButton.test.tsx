import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const deleteProject = mock(async (): Promise<unknown> => ({ ok: true }));
mock.module("@/actions/projects", () => ({ deleteProject }));

const push = mock();
const refresh = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));

const { DeleteProjectButton } = await import("./DeleteProjectButton");

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <MotionProvider>{children}</MotionProvider>
    </PoliciesProvider>
  );
}

beforeEach(() => {
  deleteProject.mockClear();
  push.mockClear();
  refresh.mockClear();
});

afterEach(cleanup);

describe("DeleteProjectButton", () => {
  it("refreshes the shell router after deleting a project so AppSidebar and Dock drop it", async () => {
    render(<DeleteProjectButton projectId={7} projectName="Night Drive" />, {
      wrapper: Wrapper,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    });

    const input = await screen.findByLabelText("Type Night Drive to confirm");
    fireEvent.change(input, { target: { value: "Night Drive" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(deleteProject).toHaveBeenCalledWith(7);
    expect(push).toHaveBeenCalledWith("/");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
