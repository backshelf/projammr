import { FormController } from "@workspace/ui/components/forms/form-controller";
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

describe("FormController", () => {
  it("takes its accessible name from the visible label, not the field key", () => {
    render(<TextForm />);
    expect(screen.getByRole("textbox", { name: "Your name" })).toBeInstanceOf(
      HTMLInputElement
    );
  });
});
