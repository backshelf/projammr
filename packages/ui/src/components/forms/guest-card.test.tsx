import {
  GuestForm,
  type GuestFormProps,
  guestSchema,
} from "@workspace/ui/components/forms/guest-card";
import { LoginForm } from "@workspace/ui/components/forms/login-card";
import { RegisterForm } from "@workspace/ui/components/forms/register-card";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

describe("GuestForm and auth form error handling", () => {
  it("rejects empty or whitespace-only display names in guestSchema and uses unique id='guest-form'", () => {
    expect(guestSchema.safeParse({ displayName: "" }).success).toBe(false);
    expect(guestSchema.safeParse({ displayName: "   " }).success).toBe(false);
    expect(guestSchema.safeParse({ displayName: "  Ada  " }).success).toBe(
      true
    );

    const { container } = render(<GuestForm />);
    expect(container.querySelector("form")?.id).toBe("guest-form");
  });

  it("surfaces updateUser error instead of proceeding with a placeholder name", async () => {
    const onSuccess = mock(() => {});
    const fakeClient = {
      signIn: {
        anonymous: mock(async () => ({ data: { token: "tok" }, error: null })),
      },
      updateUser: mock(async () => ({
        data: null,
        error: { message: "Name update rejected" },
      })),
    } as unknown as GuestFormProps["authClient"];

    render(<GuestForm onSuccess={onSuccess} authClient={fakeClient} />);

    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start commenting" }));

    expect(await screen.findByText("Name update rejected")).not.toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("supports inline layout, plain-language fallback errors, and succeeds cleanly", async () => {
    const onSuccess = mock(() => {});
    const failingClient = {
      signIn: {
        anonymous: mock(async () => ({ data: null, error: {} })),
      },
      updateUser: mock(async () => ({ data: null, error: null })),
    } as unknown as GuestFormProps["authClient"];

    render(
      <GuestForm
        layout="inline"
        onSuccess={onSuccess}
        authClient={failingClient}
      />
    );

    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start commenting" }));

    expect(
      await screen.findByText("Could not save your name. Please try again.")
    ).not.toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
    cleanup();

    const updateUser = mock(async () => ({
      data: { status: true },
      error: null,
    }));
    const okClient = {
      signIn: {
        anonymous: mock(async () => ({ data: { token: "tok" }, error: null })),
      },
      updateUser,
    } as unknown as GuestFormProps["authClient"];

    render(
      <GuestForm layout="inline" onSuccess={onSuccess} authClient={okClient} />
    );

    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "  Ada  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start commenting" }));

    await waitFor(() => {
      expect(updateUser).toHaveBeenCalledWith({ name: "Ada" });
      expect(onSuccess).toHaveBeenCalledWith({
        token: "tok",
        email: "",
        password: "",
      });
    });
  });

  it("catches thrown network errors across GuestForm, LoginForm, and RegisterForm", async () => {
    const throwingGuestClient = {
      signIn: {
        anonymous: mock(async () => {
          throw new Error("Network offline");
        }),
      },
      updateUser: mock(async () => ({ data: null, error: null })),
    } as unknown as GuestFormProps["authClient"];

    render(<GuestForm authClient={throwingGuestClient} />);
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start commenting" }));
    expect(await screen.findByText("Network offline")).not.toBeNull();
    cleanup();

    render(
      <LoginForm
        submit={async () => {
          throw new Error("Login network error");
        }}
      />
    );
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "longpassword" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Login network error")).not.toBeNull();
    cleanup();

    render(
      <RegisterForm
        submit={async () => {
          throw new Error("Register network error");
        }}
      />
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Ada" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "longpassword" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Register network error")).not.toBeNull();
  });

  it("sets standard HTML autoComplete tokens across LoginForm, RegisterForm, and GuestForm", () => {
    render(<LoginForm />);
    expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe(
      "email"
    );
    expect(screen.getByLabelText("Password").getAttribute("autocomplete")).toBe(
      "current-password"
    );
    cleanup();

    render(<RegisterForm />);
    expect(screen.getByLabelText("Name").getAttribute("autocomplete")).toBe(
      "name"
    );
    expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe(
      "email"
    );
    expect(screen.getByLabelText("Password").getAttribute("autocomplete")).toBe(
      "new-password"
    );
    cleanup();

    render(<GuestForm />);
    expect(
      screen.getByLabelText("Your name").getAttribute("autocomplete")
    ).toBe("name");
  });
});
