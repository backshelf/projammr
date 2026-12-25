"use client";

import { createProject } from "@/actions/projects";
import {
  EntityForm,
  type FieldSpec,
  useEntityForm,
} from "@/components/forms/components/EntityForm";
import { FormPair } from "@/components/forms/components/FormLayout";
import { normaliseUrl } from "@/lib/links";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Minus, Plus } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import {
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field";
import { FormController } from "@workspace/ui/components/forms/form-controller";
import { InputGroupButton } from "@workspace/ui/components/input-group";
import { richTextDocument } from "@/lib/rich-text";
import { useRouter } from "next/navigation";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { z } from "zod";

type ProjectLink = { name: string; url: string };

type ProjectFormDraft = {
  name: string;
  description: string;
  links: ProjectLink[];
};

type ProjectFormValues = {
  name: string;
  description: string;
  links: ProjectLink[];
};

/** The repeatable name + URL pairs, with add and remove. */
function LinksField({ form }: { form: UseFormReturn<ProjectFormDraft> }) {
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "links",
  });

  return (
    <FieldSet>
      <FieldLegend variant="label">Links</FieldLegend>
      <FieldDescription>
        Social media, a website, a streaming page — anywhere this project lives.
      </FieldDescription>
      <FieldGroup>
        {fields.map((field, index) => (
          <FormPair key={field.id}>
            <FormController
              control={form.control}
              name={`links.${index}.name`}
              label="Name"
              placeholder="Website"
            />
            <FormController
              control={form.control}
              name={`links.${index}.url`}
              label="URL"
              placeholder="mywebsite.com"
              inputType="url"
              trailing={
                <InputGroupButton
                  onClick={() => remove(index)}
                  className="mr-1 rounded-md"
                  variant="ghost"
                  aria-label={`Remove link ${index + 1}`}
                >
                  <Minus />
                </InputGroupButton>
              }
            />
          </FormPair>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-ink-soft"
          onClick={() => append({ name: "", url: "" })}
        >
          <Plus />
          Add link
        </Button>
      </FieldGroup>
    </FieldSet>
  );
}

/** Whether `raw` names a web address, with or without its `https://`. */
function isWebAddress(raw: string): boolean {
  // A scheme of its own that is not http(s) must not pass as a host name.
  if (
    /^[a-z][a-z\d+.-]*:\/\//i.test(raw.trim()) &&
    !/^https?:/i.test(raw.trim())
  )
    return false;
  return z.url().safeParse(normaliseUrl(raw)).success;
}

/** A row nobody filled in, which the form neither checks nor sends. */
const isBlankLink = (link: ProjectLink) =>
  link.name.trim() === "" && link.url.trim() === "";

/** A blank name gets "Name this link"; a URL that is not a web address gets
 *  "Enter a web address, such as example.com" — react-hook-form ignores
 *  field-level `rules` once a resolver is set, so the links validate here. */
export function validateLinks(value: unknown): Record<string, string> {
  const links = value as ProjectLink[];
  const errors: Record<string, string> = {};
  links.forEach((link, index) => {
    if (isBlankLink(link)) return;
    if (!link.name.trim()) errors[`links.${index}.name`] = "Name this link";
    if (!link.url.trim() || !isWebAddress(link.url)) {
      errors[`links.${index}.url`] = "Enter a web address, such as example.com";
    }
  });
  return errors;
}

export const ProjectForm = () => {
  const router = useRouter();
  const fields: FieldSpec<ProjectFormDraft>[] = [
    {
      name: "name",
      label: "Name (required)",
      type: "title",
      placeholder: "Artist or band, such as Low Tide",
    },
    {
      name: "description",
      label: "Description",
      type: "blocknote",
      blocknotePlaceholder: "Describe your project...",
      className: "min-h-24",
    },
    {
      kind: "custom",
      key: "links",
      render: (f) => <LinksField form={f} />,
      validate: validateLinks,
    },
  ];

  const { form, onSubmit, discardDraft, restored } = useEntityForm({
    fields,
    draftKey: "project",
    defaultValues: { name: "", description: "", links: [] },
    submit: (data: ProjectFormValues) =>
      createProject({
        ...data,
        links: data.links
          .filter((link) => !isBlankLink(link))
          .map((link) => ({
            name: link.name.trim(),
            url: normaliseUrl(link.url),
          })),
        description: richTextDocument(data.description),
      }),
    created: (project) => `Created project ${project.name}`,
    createdHref: (project) =>
      hrefFromParsedRoute({ kind: "project" }, project.id),
    onCreated: () => router.refresh(),
  });

  return (
    <EntityForm
      id="new-project-form"
      form={form}
      onSubmit={onSubmit}
      fields={fields}
      submitLabel="Create project"
      busyLabel="Creating…"
      discardDraft={discardDraft}
      restored={restored}
    />
  );
};
