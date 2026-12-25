import { act } from "@testing-library/react";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { describe, expect, it } from "bun:test";
import { type ReactNode, type Ref, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useForm, useWatch } from "react-hook-form";
import { Input } from "./input";

/** Hydrates `element` over its own markup after `typed` went into the field. */
async function typeThenHydrate(element: ReactNode, typed: string) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.append(container);
  const input = container.querySelector("input")!;
  input.value = typed;
  const root = await act(async () => hydrateRoot(container, element));
  return {
    input,
    output: () => container.querySelector("output")!.textContent,
    async done() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function Held({ inputRef }: { inputRef?: Ref<HTMLInputElement> }) {
  const [name, setName] = useState("");
  return (
    <>
      <Input
        ref={inputRef}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <output>{name}</output>
    </>
  );
}

function HeldByForm() {
  const { control } = useForm({ defaultValues: { name: "" } });
  return (
    <>
      <FormController control={control} name="name" label="Name" />
      <output>{useWatch({ control, name: "name" })}</output>
    </>
  );
}

describe("Input", () => {
  it("keeps what was typed before the page hydrated, and tells its owner", async () => {
    for (const element of [<Held key="state" />, <HeldByForm key="form" />]) {
      const page = await typeThenHydrate(element, "Guest Listener");
      expect(page.input.isConnected).toBe(true);
      expect(page.input.value).toBe("Guest Listener");
      expect(page.output()).toBe("Guest Listener");
      await page.done();
    }
  });

  it("hands its element to the ref it was given", async () => {
    const given: { current: HTMLInputElement | null } = { current: null };
    const page = await typeThenHydrate(<Held inputRef={given} />, "");
    expect(given.current).toBe(page.input);
    await page.done();
    expect(given.current).toBeNull();
  });
});
