// src/lib/api/formErrors.ts
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { isApiError } from "./client";

/**
 * Puts the API's per-field messages (error.fields, e.g. from VALIDATION_FAILED or
 * PASSWORD_BREACHED) on the matching form fields. Returns true if at least one field
 * got a message, so the caller can skip the general error banner.
 */
export const applyApiFieldErrors = <T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fieldNames: readonly Path<T>[],
): boolean => {
  if (!isApiError(error)) return false;
  let applied = false;
  for (const name of fieldNames) {
    const message = error.fields[name]?.[0];
    if (message) {
      setError(name, { type: "server", message }, { shouldFocus: !applied });
      applied = true;
    }
  }
  return applied;
};
