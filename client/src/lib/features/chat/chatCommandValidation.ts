// src/lib/features/chat/chatCommandValidation.ts
//
// Checks a slash command before it is sent, so a wrong command or a wrong argument is
// explained under the input instead of failing in the room. The server checks the same
// things again; this is only for quick, friendly feedback.
import { parseSlowMode } from "./chatActivity";
import { CHAT_COMMANDS, type ChatCommand } from "./chatCommands";
import { canActOn, canDo, ROLE_LABELS, type RoomStanding } from "./chatPermissions";
import type { ChatRole } from "./chatTypes";

export const POLL_MAX_OPTIONS = 10;
export const POLL_TEXT_MAX_LENGTH = 200;
export const TIMEOUT_MAX_MINUTES = 43_200; // 30 days
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;

/**
 * The reason at the end of /timeout, /kick and /ban, written in double quotes:
 * /kick jonas "spamming links". Returns the text inside the quotes, or what's wrong.
 */
export const parseQuotedReason = (
  text: string,
  example: string,
): { reason: string | null; error: string | null } => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return { reason: null, error: `Add a reason in double quotes: ${example}` };
  }
  if (!trimmed.startsWith('"')) {
    return { reason: null, error: `Put the reason in double quotes: ${example}` };
  }
  const closing = trimmed.indexOf('"', 1);
  if (closing === -1) {
    return { reason: null, error: 'Close the reason with a second ".' };
  }
  if (trimmed.slice(closing + 1).trim() !== "") {
    return { reason: null, error: "Nothing can come after the reason's closing quote." };
  }
  const reason = trimmed.slice(1, closing).trim();
  if (reason.length < REASON_MIN_LENGTH) {
    return {
      reason: null,
      error: `The reason needs at least ${REASON_MIN_LENGTH} characters.`,
    };
  }
  if (reason.length > REASON_MAX_LENGTH) {
    return { reason: null, error: `The reason can be at most ${REASON_MAX_LENGTH} characters.` };
  }
  return { reason, error: null };
};

export type CommandContext = {
  /** Your role and permissions in this room; null when you aren't a member. */
  me: RoomStanding | null;
  myUsername: string | null;
  /** The room creator's username, when known. */
  ownerUsername: string | null;
  /** Is there a member with this username in the room (case ignored)? */
  isMember: (username: string) => boolean;
  /** Their role, when they are in the loaded member list (case ignored). */
  roleOf: (username: string) => ChatRole | null;
  /** Are they timed out right now? null when unknown. */
  isTimedOut: (username: string) => boolean | null;
};

export type CommandCheck = {
  /** The command the text starts with, when it is a known one. */
  command: ChatCommand | null;
  /** What's wrong, in plain words; null when it can be sent. */
  error: string | null;
};

const stripAt = (name: string) => (name.startsWith("@") ? name.slice(1) : name);

/** text must start with "/". */
export const checkCommand = (text: string, context: CommandContext): CommandCheck => {
  const trimmed = text.trim();
  const words = trimmed.split(/\s+/);
  const name = words[0].slice(1).toLowerCase();
  const args = words.slice(1);
  const rest = trimmed.slice(words[0].length).trim();

  if (name === "") {
    return { command: null, error: "Type a command name after /, or pick one from the list." };
  }

  const command = CHAT_COMMANDS.find((c) => c.cmd === name) ?? null;
  if (!command) {
    return {
      command: null,
      error: `Command "/${name}" not found. Open Commands to see the list.`,
    };
  }

  if (command.ownerOnly) {
    const isOwner =
      !!context.myUsername &&
      context.myUsername.toLowerCase() === context.ownerUsername?.toLowerCase();
    if (!isOwner) {
      return { command, error: `Only the room's owner can use /${command.cmd}.` };
    }
  }

  if (command.permission && !canDo(context.me, command.permission)) {
    return {
      command,
      error: `You don't have permission to use /${command.cmd} in this room. A red moderator can give it to you.`,
    };
  }

  // A username argument: there, well formed, and (unless it's /unban, whose person has
  // already left) a member you are allowed to act on.
  const checkTarget = (mustBeMember: boolean): string | null => {
    if (args.length === 0) {
      return `Say who: ${command.usage}`;
    }
    const target = stripAt(args[0]);
    if (!/^[a-zA-Z0-9._]{3,20}$/.test(target)) {
      return `"${args[0]}" isn't a valid username.`;
    }
    const lower = target.toLowerCase();
    if (context.myUsername !== null && lower === context.myUsername.toLowerCase()) {
      return `You can't use /${command.cmd} on yourself.`;
    }
    if (!mustBeMember) return null;
    if (!context.isMember(target)) {
      return `No member called "${target}" in this room.`;
    }
    const targetRole = context.roleOf(target);
    if (targetRole !== null) {
      const allowed = canActOn({
        actorId: context.myUsername?.toLowerCase(),
        actorRole: context.me?.role,
        targetId: lower,
        targetRole,
        ownerId: context.ownerUsername?.toLowerCase(),
      });
      if (!allowed) {
        return lower === context.ownerUsername?.toLowerCase()
          ? `${target} created this room, so no one can moderate them.`
          : `${target} is a ${ROLE_LABELS[targetRole].toLowerCase()}, so you can't use /${command.cmd} on them.`;
      }
    }
    return null;
  };

  switch (command.cmd) {
    case "slowmode":
      return {
        command,
        error:
          args.length === 1 && parseSlowMode(args[0]) !== null
            ? null
            : `Pick one: ${command.usage}`,
      };

    case "dice":
      return {
        command,
        error: args.length > 0 ? "/dice doesn't take anything after it. Just send /dice." : null,
      };

    case "poll": {
      if (rest === "") {
        return { command, error: `Write the question and the options: ${command.example}` };
      }
      const parts = rest.split("|").map((part) => part.trim());
      const [question, ...options] = parts;
      if (!question) {
        return { command, error: "The poll needs a question before the first |." };
      }
      if (options.length < 2) {
        return {
          command,
          error: "A poll needs at least 2 options, separated with |: /poll Question | Option 1 | Option 2",
        };
      }
      if (options.some((option) => option === "")) {
        return { command, error: "One of the options is empty. Remove the extra |." };
      }
      if (options.length > POLL_MAX_OPTIONS) {
        return { command, error: `A poll can have at most ${POLL_MAX_OPTIONS} options.` };
      }
      if (parts.some((part) => part.length > POLL_TEXT_MAX_LENGTH)) {
        return {
          command,
          error: `The question and each option can be at most ${POLL_TEXT_MAX_LENGTH} characters.`,
        };
      }
      const lower = options.map((option) => option.toLowerCase());
      if (new Set(lower).size !== lower.length) {
        return { command, error: "Two options are the same. Make each option different." };
      }
      return { command, error: null };
    }

    case "kick":
    case "ban": {
      const targetError = checkTarget(true);
      if (targetError) return { command, error: targetError };
      const afterName = rest.slice(words[1].length);
      return { command, error: parseQuotedReason(afterName, command.example).error };
    }

    case "untimeout": {
      if (args.length > 1) {
        return { command, error: "/untimeout takes only a username." };
      }
      const targetError = checkTarget(true);
      if (targetError) return { command, error: targetError };
      const target = stripAt(args[0]);
      return {
        command,
        error: context.isTimedOut(target) === false ? `${target} isn't timed out.` : null,
      };
    }

    case "unban":
      if (args.length > 1) {
        return { command, error: "/unban takes only a username." };
      }
      return { command, error: checkTarget(false) };

    case "timeout": {
      const targetError = checkTarget(true);
      if (targetError) return { command, error: targetError };
      let afterName = rest.slice(words[1].length).trim();
      const minutes = args[1];
      if (minutes !== undefined && /^\d/.test(minutes)) {
        if (!/^\d+$/.test(minutes)) {
          return { command, error: "Minutes must be a whole number, like 15." };
        }
        const value = Number(minutes);
        if (value < 1 || value > TIMEOUT_MAX_MINUTES) {
          return {
            command,
            error: `A timeout is between 1 and ${TIMEOUT_MAX_MINUTES} minutes (30 days).`,
          };
        }
        afterName = afterName.slice(minutes.length);
      }
      return { command, error: parseQuotedReason(afterName, command.example).error };
    }

    default:
      return { command, error: null };
  }
};
