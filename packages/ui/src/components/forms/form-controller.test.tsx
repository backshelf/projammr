import { FormController } from "@workspace/ui/components/forms/form-controller";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { cleanup, render, screen } from "@testing-library/react";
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
});
