"use client";

import { ROLE_CAN } from "@/lib/roles";
import type { AssignableRole } from "@workspace/api/api";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import type { ComponentProps } from "react";

/** A role to give someone, each with what it lets them do. */
export function RoleSelect({
  value,
  roles,
  onChange,
  disabled,
  ...trigger
}: {
  value: AssignableRole;
  roles: AssignableRole[];
  onChange: (role: AssignableRole) => void;
  disabled?: boolean;
} & Pick<
  ComponentProps<typeof SelectTrigger>,
  "aria-label" | "className" | "size"
>) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as AssignableRole)}
      disabled={disabled}
      items={roles.map((role) => ({ value: role, label: role }))}
    >
      <SelectTrigger {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map((role) => (
          <SelectItem key={role} value={role} className="pr-8">
            <span className="flex flex-col">
              <span>{role}</span>
              <span className="text-micro text-ink-soft">
                Can {ROLE_CAN[role]}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
