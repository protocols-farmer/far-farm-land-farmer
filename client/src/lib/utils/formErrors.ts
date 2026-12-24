// src/lib/utils/formErrors.ts
//
// react-hook-form keeps errors in the shape of the form: a list field (tags, pictures)
// has its message on `root` or on each item, not on the field itself. These read them
// all, so a form can never show "undefined" instead of the real reason.

type ErrorNode = { message?: unknown; root?: unknown; [key: string]: unknown } | unknown;

/** The first readable message of one field (its own, its list's, or one of its items'). */
export const fieldErrorMessage = (error: ErrorNode): string | undefined => {
  if (!error || typeof error !== "object") return undefined;
  const node = error as Record<string, unknown>;
  if (typeof node.message === "string" && node.message !== "") return node.message;

  const root = node.root as Record<string, unknown> | undefined;
  if (root && typeof root.message === "string" && root.message !== "") return root.message;

  if (Array.isArray(error)) {
    for (let index = 0; index < error.length; index++) {
      const itemMessage = fieldErrorMessage(error[index]);
      if (itemMessage) return error.length > 1 ? `Item ${index + 1}: ${itemMessage}` : itemMessage;
    }
  }
  return undefined;
};

/** One readable message per field with an error, for a "please fix" summary. */
export const formErrorMessages = (errors: Record<string, unknown>): string[] => {
  const messages: string[] = [];
  for (const error of Object.values(errors)) {
    const message = fieldErrorMessage(error);
    if (message && !messages.includes(message)) messages.push(message);
  }
  return messages;
};
