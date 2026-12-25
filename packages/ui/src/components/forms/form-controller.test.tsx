import { FormController } from "@workspace/ui/components/forms/form-controller";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { useForm } from "react-hook-form";

afterEach(cleanup);

function TextForm() {
  const form = useForm({ defaultValues: { displayName: "" } });
  return (
    <FormController
      name="displayName"
      control={form.control}
      label="Your name"
      type="input"
    />
  );
}

function SelectForm() {
  const form = useForm({
    defaultValues: { status: "" },
    errors: { status: { type: "manual", message: "Pick a status" } },
  });
  return (
    <MotionProvider>
      <FormController
        name="status"
        control={form.control}
        label="Track status"
        type="select"
        options={["Draft", "Mixing"]}
        placeholder="Choose status"
        className="w-48"
      />
    </MotionProvider>
  );
}

function AutoCompleteForm() {
  const form = useForm({
    defaultValues: {
      email: "",
      title: "",
      handle: "",
      status: "",
    },
  });
  return (
    <MotionProvider>
      <FormController
        name="email"
        control={form.control}
        label="Email"
        type="input"
        inputType="email"
        autoComplete="email"
      />
      <FormController
        name="title"
        control={form.control}
        label="Title"
        type="title"
        autoComplete="organization-title"
      />
      <FormController
        name="handle"
        control={form.control}
        label="Handle"
        type="input"
        autoComplete="username"
        trailing={<button type="button">Clear</button>}
      />
      <FormController
        name="status"
        control={form.control}
        label="Status"
        type="select"
        options={["Draft", "Mixing"]}
        autoComplete="off"
      />
    </MotionProvider>
  );
}

function DescribedByInputForm({
  description,
  errorMessage,
  includeEmptyError = false,
}: {
  description?: string;
  errorMessage?: string;
  includeEmptyError?: boolean;
}) {
  const form = useForm({
    defaultValues: { password: "" },
    errors: errorMessage
      ? { password: { type: "manual", message: errorMessage } }
      : includeEmptyError
        ? { password: { type: "manual", message: "" } }
        : undefined,
  });

  return (
    <>
      <FormController
        name="password"
        control={form.control}
        label="Password"
        type="input"
        inputType="password"
        description={description}
      />
      <button type="button" onClick={() => form.clearErrors("password")}>
        Clear error
      </button>
    </>
  );
}

describe("a password field", () => {
  it("shows and hides what was typed", () => {
    render(<DescribedByInputForm />);
    const field = screen.getByLabelText("Password") as HTMLInputElement;
    expect(field.type).toBe("password");

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field.type).toBe("password");
  });
});

function DescribedBySelectForm({
  description,
  errorMessage,
}: {
  description?: string;
  errorMessage?: string;
}) {
  const form = useForm({
    defaultValues: { status: "" },
    errors: errorMessage
      ? { status: { type: "manual", message: errorMessage } }
      : undefined,
  });

  return (
    <MotionProvider>
      <FormController
        name="status"
        control={form.control}
        label="Track status"
        type="select"
        options={["Draft", "Mixing"]}
        description={description}
      />
    </MotionProvider>
  );
}

function DuplicateNameForms() {
  const emailForm = useForm({ defaultValues: { currentPassword: "" } });
  const passwordForm = useForm({ defaultValues: { currentPassword: "" } });

  return (
    <>
      <form aria-label="Change email">
        <FormController
          name="currentPassword"
          control={emailForm.control}
          label="Current password"
          type="input"
          inputType="password"
        />
      </form>
      <form aria-label="Change password">
        <FormController
          name="currentPassword"
          control={passwordForm.control}
          label="Current password"
          type="input"
          inputType="password"
        />
      </form>
    </>
  );
}

function ExplicitIdForm() {
  const form = useForm({
    defaultValues: { email: "" },
    errors: { email: { type: "manual", message: "Invalid email" } },
  });
  return (
    <FormController
      id="custom-email"
      name="email"
      control={form.control}
      label="Email"
      description="Used for sign in"
    />
  );
}

describe("FormController", () => {
  it("takes its accessible name from the visible label, not the field key", () => {
    render(<TextForm />);
    expect(screen.getByRole("textbox", { name: "Your name" })).toBeInstanceOf(
      HTMLInputElement
    );
  });

  it("wires id, aria-invalid, placeholder, and className on type='select'", () => {
    render(<SelectForm />);
    const trigger = screen.getByRole("combobox", { name: "Track status" });
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.className).toContain("w-48");
    expect(trigger.textContent).toContain("Choose status");
  });

  it("forwards autoComplete to input, InputGroupInput, and title inputs, but not SelectTrigger", () => {
    render(<AutoCompleteForm />);

    expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe(
      "email"
    );
    expect(screen.getByLabelText("Title").getAttribute("autocomplete")).toBe(
      "organization-title"
    );
    expect(screen.getByLabelText("Handle").getAttribute("autocomplete")).toBe(
      "username"
    );
    expect(
      screen
        .getByRole("combobox", { name: "Status" })
        .getAttribute("autocomplete")
    ).toBeNull();
  });

  it("omits aria-describedby when neither description nor error is rendered", () => {
    render(<TextForm />);
    expect(
      screen.getByLabelText("Your name").getAttribute("aria-describedby")
    ).toBeNull();
  });

  it("links description and error via aria-describedby on input and removes error id when cleared", () => {
    render(
      <DescribedByInputForm
        description="At least 12 characters"
        errorMessage="Password is too short"
      />
    );

    const input = screen.getByLabelText("Password");
    const ids = input.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[0]!)?.textContent).toBe(
      "At least 12 characters"
    );
    expect(document.getElementById(ids[1]!)?.textContent).toBe(
      "Password is too short"
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear error" }));

    const afterClearIds =
      input.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(afterClearIds).toEqual([ids[0]!]);
    expect(document.getElementById(ids[1]!)).toBeNull();
  });

  it("does not emit a dangling error id in aria-describedby when error has no message", () => {
    render(<DescribedByInputForm includeEmptyError />);
    const input = screen.getByLabelText("Password");
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("links description and error via aria-describedby on select", () => {
    render(
      <DescribedBySelectForm
        description="Current production stage"
        errorMessage="Pick a status"
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Track status" });
    const ids = trigger.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[0]!)?.textContent).toBe(
      "Current production stage"
    );
    expect(document.getElementById(ids[1]!)?.textContent).toBe("Pick a status");
  });

  it("generates unique ids when two FormControllers share the same name", () => {
    const { container } = render(<DuplicateNameForms />);

    const inputs = screen.getAllByLabelText("Current password");
    const labels = Array.from(container.querySelectorAll("label"));

    expect(inputs).toHaveLength(2);
    expect(labels).toHaveLength(2);
    expect(inputs[0]!.id).not.toBe("");
    expect(inputs[1]!.id).not.toBe("");
    expect(inputs[0]!.id).not.toBe(inputs[1]!.id);
    expect(labels[0]!.htmlFor).toBe(inputs[0]!.id);
    expect(labels[1]!.htmlFor).toBe(inputs[1]!.id);
    expect(document.getElementById(labels[0]!.htmlFor)).toBe(inputs[0]!);
    expect(document.getElementById(labels[1]!.htmlFor)).toBe(inputs[1]!);
  });

  it("preserves explicit caller-supplied id and derives description/error ids from it", () => {
    render(<ExplicitIdForm />);

    const input = screen.getByLabelText("Email");
    expect(input.id).toBe("custom-email");
    expect(input.getAttribute("aria-describedby")).toBe(
      "custom-email-description custom-email-error"
    );
    expect(
      document.getElementById("custom-email-description")?.textContent
    ).toBe("Used for sign in");
    expect(document.getElementById("custom-email-error")?.textContent).toBe(
      "Invalid email"
    );
  });
});
